/* 解说音频测量（零依赖）：读 WAV，按能量切出说话区间，量音高、语速、停顿、响度。
   供 build.mjs 在同一句的多遍合成里挑最贴近目标的一遍。 */
export function readWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('不是 WAV 文件');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4), body = off + 8;
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === 'data') { data = buf.subarray(body, Math.min(body + size, buf.length)); break; }
    off = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV 里缺 fmt 或 data');
  const width = fmt.bits / 8, ch = fmt.channels, n = Math.floor(data.length / (ch * width));
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) {
      const p = (i * ch + c) * width;
      if (fmt.bits === 16) s += data.readInt16LE(p) / 32768;
      else if (fmt.bits === 32 && fmt.format === 3) s += data.readFloatLE(p);
      else if (fmt.bits === 24) s += ((data[p] | data[p + 1] << 8 | data[p + 2] << 16) << 8 >> 8) / 8388608;
      else if (fmt.bits === 32) s += data.readInt32LE(p) / 2147483648;
      else throw new Error('不支持的 WAV 采样格式');
    }
    mono[i] = s / ch;
  }
  return { rate: fmt.rate, samples: mono };
}

const q = (arr, p) => { const a = Float64Array.from(arr).sort(), i = (a.length - 1) * p, lo = Math.floor(i); return a.length ? a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo) : NaN; };

export function analyze(wav, chars) {
  const sr = wav.rate, x = wav.samples;
  const dur = x.length / sr;
  const win = Math.round(sr * 0.03), hop = Math.round(sr * 0.01);
  const n = x.length > win ? Math.floor((x.length - win) / hop) + 1 : 0;
  if (!n) return { empty: true, dur };
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop, e = j + win; j < e; j++) s += x[j] * x[j]; rms[i] = Math.sqrt(s / win); }
  /* 说话帧：能量在 95 分位以下 35 dB 以内；30 毫秒以内的空隙不算断开 */
  const thr = q(rms, 0.95) * Math.pow(10, -35 / 20);
  const on = new Uint8Array(n);
  for (let i = 0; i < n; i++) on[i] = rms[i] > thr ? 1 : 0;
  for (let i = 0; i < n; i++) if (!on[i]) { let j = i; while (j < n && !on[j]) j++; if (j - i <= 3 && i > 0 && j < n) for (let k = i; k < j; k++) on[k] = 1; i = j; }
  const first = on.indexOf(1), last = on.lastIndexOf(1);
  if (first < 0) return { empty: true, dur };
  let energy = 0; for (let i = 0; i < x.length; i++) energy += x[i] * x[i];
  /* 停顿：说话区间内 180 毫秒以上的静音 */
  let pauseTotal = 0, pauseMax = 0, pauses = 0;
  for (let i = first; i <= last;) {
    if (on[i]) { i++; continue; }
    let j = i; while (j <= last && !on[j]) j++;
    const len = (j - i) * hop / sr;
    if (len >= 0.18) { pauses++; pauseTotal += len; pauseMax = Math.max(pauseMax, len); }
    i = j;
  }
  /* 音高：每个说话帧取 40 毫秒窗做归一化自相关，取 90–520 Hz 里相关最大的周期 */
  const lagMin = Math.floor(sr / 520), lagMax = Math.ceil(sr / 90), pw = Math.round(sr * 0.04);
  const f0 = [];
  for (let i = first; i <= last; i += 2) {
    if (!on[i]) continue;
    const s0 = Math.min(Math.max(i * hop + (win - pw >> 1), 0), Math.max(x.length - pw, 0));
    let e0 = 0; for (let j = s0; j < s0 + pw; j++) e0 += x[j] * x[j];
    if (e0 <= 0) continue;
    let best = 0, bestLag = 0;
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let r = 0, ea = 0, eb = 0;
      for (let j = s0; j < s0 + pw - lag; j++) { r += x[j] * x[j + lag]; ea += x[j] * x[j]; eb += x[j + lag] * x[j + lag]; }
      r /= Math.sqrt(ea * eb) || 1e-12;
      if (r > best) { best = r; bestLag = lag; }
    }
    if (best > 0.5) f0.push(sr / bestLag);
  }
  const span = (last - first) * hop / sr + 0.03;
  const med = f0.length ? q(f0, 0.5) : NaN;
  return {
    dur: +dur.toFixed(3), lead: +(first * hop / sr).toFixed(3), tail: +Math.max(0, dur - ((last * hop + win) / sr)).toFixed(3),
    span: +span.toFixed(3), f0: med, f0P10: q(f0, 0.1), f0P90: q(f0, 0.9), f0N: f0.length,
    rate: chars ? +(chars / span).toFixed(2) : NaN,
    pauseRatio: +(pauseTotal / span).toFixed(3), pauseMax: +pauseMax.toFixed(2), pauses,
    rmsDb: +(10 * Math.log10(energy / x.length + 1e-12)).toFixed(1)
  };
}

/* 越小越贴近目标：音高、语速各 1 分/半音级，停顿、起伏、响度半权，首尾静音和长停顿另计 */
export function scoreTake(m, t) {
  const parts = {
    pitch: Math.abs(12 * Math.log2(m.f0 / t.pitch)),
    rate: Math.abs(m.rate - t.rate) / t.rate * 4,
    pause: Math.abs(m.pauseRatio - t.pause) * 20,
    span: Math.abs((m.f0P90 - m.f0P10) - (t.span || 150)) / (t.span || 150) * 2,
    rms: Math.abs(m.rmsDb + 18) / 2,
    sil: Math.max(0, m.pauseMax - 0.9) * 10 + Math.max(0, m.tail - 0.6) * 10 + Math.max(0, m.lead - 0.4) * 10
  };
  const w = { pitch: 1, rate: 1, pause: 0.5, span: 0.5, rms: 0.5, sil: 1 };
  return { score: Object.keys(parts).reduce((s, k) => s + parts[k] * w[k], 0), parts };
}
