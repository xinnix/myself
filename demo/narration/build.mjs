#!/usr/bin/env node
// 解说配音脚本（Node 22，零依赖；母版处理要用 ffmpeg）。要先启动 VoiceStudio（open -a VoiceStudio）。
//   node narration/build.mjs run [标识,标识]   按 voice.json 生成 assets/narration/<标识>.mp3（只重生成改动过的段）
//   node narration/build.mjs check             核对：每一段口播都有音频文件
//   node narration/build.mjs list              列出 VoiceStudio 里的音色档案
// 改口播稿：直接改 narration.js，再运行 run。
//
// 声音怎么保持统一（参数在 voice.json）：
//   1. 用「克隆」而不是「按描述设计」：reference.wav 是定好的参考音色，每一段都照着它克隆，音色不漂。
//   2. 每一段合成 takes 遍，量音高、语速、停顿，挑最贴近目标的一遍（measure.mjs）。
//   3. 母版处理：首尾静音修到固定长度，响度统一到 -16 LUFS。
import { readFile, writeFile, mkdir, mkdtemp, stat, readdir, rm } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav, analyze, scoreTake } from './measure.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const BASE = process.env.VOICESTUDIO_URL || 'http://127.0.0.1:3900';
const OUT = path.join(ROOT, 'assets', 'narration');
const MANIFEST = path.join(OUT, 'manifest.json');
const VOICE_FILE = path.join(HERE, 'voice.json');
const LOUDNESS = { I: -16, TP: -1.5, LRA: 9 };      // 解说响度：-16 LUFS，真峰值 -1.5 dB
const LEAD = 0.08, TAIL = 0.25;                     // 每段开头、结尾留的静音（秒）
const TEMPO_UP = 1.10, TEMPO_DOWN = 1 / 1.08;      // 变速不变调的幅度上限：加快不超过 10%，放慢不超过 8%
const sha1 = s => createHash('sha1').update(s).digest('hex');
const count = s => [...s.replace(/[，。；：、？！—…\s]/g, '')].length;

async function loadClips() {
  const ctx = { window: {} };
  vm.runInNewContext(await readFile(path.join(ROOT, 'narration.js'), 'utf8'), ctx);
  return ctx.window.DEMO_NARRATION.clips;
}
async function health() {
  const r = await fetch(BASE + '/health');
  if (!r.ok) throw new Error('VoiceStudio 没有响应：' + BASE + '（先运行 open -a VoiceStudio）');
  return r.json();
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function listProfiles() {
  const r = await fetch(BASE + '/profiles');
  if (!r.ok) throw new Error('读取音色档案失败 ' + r.status);
  const all = await r.json();
  return Array.isArray(all) ? all : (all.profiles || all.items || Object.values(all));
}
async function ensureProfile(v) {
  const all = await listProfiles();
  const hit = all.find(p => p.name === v.name);
  if (hit) return hit.profile_id || hit.id;
  const ref = path.join(HERE, v.reference);
  if (!existsSync(ref)) throw new Error('缺参考音频 narration/' + v.reference);
  const fd = new FormData();
  fd.append('name', v.name);
  fd.append('kind', 'clone');
  fd.append('ref_text', v.referenceText || '');
  fd.append('language', 'zh');
  fd.append('ref_audio', new Blob([await readFile(ref)], { type: 'audio/wav' }), v.reference);
  const r = await fetch(BASE + '/profiles', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('建参考音色档案失败 ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const p = await r.json();
  console.log('已按 ' + v.reference + ' 建好参考音色档案 ' + (p.profile_id || p.id));
  return p.profile_id || p.id;
}
async function selectEngine(v) {
  const body = { family: 'tts', backend_id: v.engine };
  if (v.engine === 'mlx-audio') body.model_id = v.model;
  const r = await fetch(BASE + '/engines/select', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('VoiceStudio 里选不了 ' + v.engine + (v.model ? ' / ' + v.model : '') + '：' + (await r.text()).slice(0, 240) + '（没装的话先在 VoiceStudio 的 Models 里装）');
}

/* 串行请求；忙（429）或临时不可用（503 / 5xx）就退避重试 */
async function synthesize(text, voice, v, seed) {
  const body = { model: v.engine, input: text, voice, response_format: 'wav', language: 'zh', seed };
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(BASE + '/v1/audio/speech', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    const wait = r.status === 429 || r.status === 503 || r.status >= 500;
    const retryAfter = Number(r.headers.get('retry-after'));
    if (!wait || attempt >= 7) throw new Error('合成失败 ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const ms = Math.max(3000, (retryAfter || 0) * 1000 || attempt * 6000);
    console.log('  忙碌 ' + r.status + '，' + Math.round(ms / 1000) + ' 秒后重试（第 ' + attempt + ' 次）');
    await sleep(ms);
  }
}

function ff(args) {
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error) throw new Error('找不到 ffmpeg：' + r.error.message);
  if (r.status !== 0) throw new Error('ffmpeg 出错：' + (r.stderr || '').slice(-300));
  return r;
}

/* 母版：首尾静音修到固定长度 → 变速不变调、把语速微调到目标 → 两遍响度归一 → mp3 */
function master(src, m, dst, rateTarget) {
  const ss = Math.max(0, m.lead - LEAD);
  const len = Math.max(0.2, m.dur - ss - m.tail + TAIL);
  const tempo = (!rateTarget || !m.rate) ? 1 : Math.min(TEMPO_UP, Math.max(TEMPO_DOWN, rateTarget / m.rate));
  const useTempo = Math.abs(tempo - 1) >= 0.02 ? tempo : 1;      // 差 2% 以内不动
  const out = len / useTempo;                       // 变速后的时长
  const cut = ['-ss', ss.toFixed(3), '-t', len.toFixed(3), '-i', src];
  const pre = useTempo === 1 ? '' : `atempo=${useTempo.toFixed(4)},`;
  const norm = `loudnorm=I=${LOUDNESS.I}:TP=${LOUDNESS.TP}:LRA=${LOUDNESS.LRA}`;
  const err = ff([...cut, '-af', pre + norm + ':print_format=json', '-f', 'null', '-']).stderr;
  const j = JSON.parse(err.slice(err.lastIndexOf('{'), err.lastIndexOf('}') + 1));
  const lin = `${norm}:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
  ff([...cut, '-af', `${pre}${lin},afade=t=out:st=${(out - 0.03).toFixed(3)}:d=0.03`, '-ar', '24000', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '128k', '-y', dst]);
  return { ss: +ss.toFixed(3), len: +out.toFixed(3), tempo: useTempo };
}
/* 某一段的指纹：口播稿 + 引擎 + 参考音频 + 目标，任何一样变了就重配 */
function stampOf(v, text, refHash) { return sha1(JSON.stringify({ text, engine: v.engine, model: v.model, name: v.name, reference: refHash, targets: v.targets, takes: v.takes, seed: v.seed, lead: LEAD, tail: TAIL })); }

async function cmdRun() {
  const h = await health();
  if (!existsSync(VOICE_FILE)) throw new Error('缺 narration/voice.json');
  const v = JSON.parse(await readFile(VOICE_FILE, 'utf8'));
  const clips = await loadClips();
  await mkdir(OUT, { recursive: true });
  const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : {};
  const only = (process.argv[3] || '').split(',').filter(Boolean);
  const refFile = path.join(HERE, v.reference);
  if (!existsSync(refFile)) throw new Error('缺参考音频 narration/' + v.reference);
  const refHash = sha1(readFileSync(refFile));
  const todo = [];
  for (const key of Object.keys(clips)) {
    const hash = stampOf(v, clips[key], refHash);
    const file = path.join(OUT, key + '.mp3');
    const fresh = manifest[key] && manifest[key].hash === hash && existsSync(file) && (await stat(file)).size > 1000;
    if (!fresh && (!only.length || only.includes(key))) todo.push({ key, hash, file });
  }
  console.log('VoiceStudio ' + h.version + ' · ' + v.engine + (v.model ? ' / ' + v.model : '') + ' · 音色「' + v.name + '」· 共 ' + Object.keys(clips).length + ' 段，需要生成 ' + todo.length + ' 段');
  if (!todo.length) return;
  const voice = await ensureProfile(v);
  await selectEngine(v);
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'nar-'));
  const t0 = Date.now();
  try {
    for (const job of todo) {
      const text = clips[job.key], chars = count(text);
      const sid = parseInt(createHash('md5').update(job.key).digest('hex').slice(0, 6), 16);
      let best = null;
      for (let n = 1; n <= (v.takes || 3); n++) {
        const buf = await synthesize(text, voice, v, (v.seed || 1) + sid * 7 + n);
        const wav = path.join(tmp, 'take.wav');
        await writeFile(wav, buf);
        const m = analyze(readWav(buf), chars);
        if (m.empty) continue;
        const { score } = scoreTake(m, v.targets);
        console.log('  ' + job.key + ' 第 ' + n + ' 遍：音高 ' + m.f0.toFixed(0) + ' Hz · 语速 ' + m.rate + ' · 停顿 ' + Math.round(m.pauseRatio * 100) + '% · 得分 ' + score.toFixed(2));
        if (!best || score < best.score) best = { score, m, wav };
      }
      if (!best) throw new Error(job.key + ' 合成不出有效音频');
      const info = master(best.wav, best.m, job.file, v.targets.rate);
      manifest[job.key] = { hash: job.hash, bytes: (await stat(job.file)).size, at: new Date().toISOString(), take: { f0: +best.m.f0.toFixed(1), rate: best.m.rate, pause: best.m.pauseRatio, score: +best.score.toFixed(2) }, seconds: info.len, tempo: info.tempo };
      await writeFile(MANIFEST, JSON.stringify(manifest, null, 1));
      console.log(job.key + ' 完成，' + info.len + ' 秒（本段用时 ' + ((Date.now() - t0) / 1000).toFixed(0) + ' 秒）');
    }
  } finally { await rm(tmp, { recursive: true, force: true }); }
  for (const key of Object.keys(manifest)) if (!clips[key]) { delete manifest[key]; await rm(path.join(OUT, key + '.mp3'), { force: true }); }
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 1));
}

/* adopt：把别处已经挑好、命好名的 WAV（<标识>.wav）做母版处理并登记 */
async function cmdAdopt() {
  const dir = process.argv[3];
  if (!dir || !existsSync(dir)) throw new Error('用法：node narration/build.mjs adopt <放着 <标识>.wav 的目录>');
  if (!existsSync(VOICE_FILE)) throw new Error('缺 narration/voice.json');
  const v = JSON.parse(await readFile(VOICE_FILE, 'utf8'));
  const clips = await loadClips();
  await mkdir(OUT, { recursive: true });
  const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : {};
  const refFile = path.join(HERE, v.reference);
  const refHash = existsSync(refFile) ? sha1(readFileSync(refFile)) : '';
  let n = 0, seconds = 0;
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.wav')).sort()) {
    const key = f.slice(0, -4);
    if (!clips[key]) continue;
    const src = path.join(dir, f);
    const m = analyze(readWav(await readFile(src)), count(clips[key]));
    if (m.empty) throw new Error(f + ' 没有检测到声音');
    const dst = path.join(OUT, key + '.mp3');
    const info = master(src, m, dst, v.targets.rate);
    manifest[key] = { hash: stampOf(v, clips[key], refHash), bytes: (await stat(dst)).size, at: new Date().toISOString(), take: { f0: +m.f0.toFixed(1), rate: m.rate, pause: m.pauseRatio }, seconds: info.len, tempo: info.tempo };
    n++; seconds += info.len;
  }
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 1));
  console.log('已收编 ' + n + ' 段到 assets/narration，合计 ' + seconds.toFixed(0) + ' 秒');
}

async function cmdCheck() {
  const clips = await loadClips();
  const missing = [], ok = [];
  for (const key of Object.keys(clips)) {
    const f = path.join(OUT, key + '.mp3');
    if (existsSync(f) && (await stat(f)).size > 1000) ok.push(key); else missing.push(key);
  }
  const extra = existsSync(OUT) ? (await readdir(OUT)).filter(f => f.endsWith('.mp3') && !clips[f.slice(0, -4)]) : [];
  console.log('口播 ' + Object.keys(clips).length + ' 段：有音频 ' + ok.length + '，缺 ' + missing.length + (extra.length ? '，多余的音频 ' + extra.length : ''));
  if (missing.length) console.log('  缺：' + missing.join(', '));
  if (extra.length) console.log('  多余：' + extra.join(', '));
  return missing.length === 0;
}

async function cmdList() {
  for (const p of await listProfiles()) console.log((p.profile_id || p.id) + '  ' + p.name + '  ' + (p.kind || '') + '  ' + (p.language || ''));
}

const cmd = process.argv[2];
try {
  if (cmd === 'run') await cmdRun();
  else if (cmd === 'adopt') await cmdAdopt();
  else if (cmd === 'check') process.exit((await cmdCheck()) ? 0 : 1);
  else if (cmd === 'list') await cmdList();
  else console.log('用法：node narration/build.mjs run [标识,…] | adopt <目录> | check | list');
} catch (err) {
  console.error('出错：' + err.message);
  process.exit(1);
}
