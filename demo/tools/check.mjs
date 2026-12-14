#!/usr/bin/env node
// 演示的自检工具。只在改了页面之后用，讲的时候用不到。需要 Node 22 和 Chrome（路径可用环境变量 CHROME 覆盖）。
//   node tools/check.mjs previews     重新生成总览缩略图 assets/previews/<标识>.png。改了页面或文案之后跑一次，否则总览里还是旧图。
//   node tools/check.mjs walkthrough  照着主讲人的操作，从第一屏点到最后一屏，每一步核对状态，列出 ok / FAIL。
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PAGE = 'file://' + path.join(ROOT, 'index.html');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9400 + Math.floor(Math.random() * 400);
const PROFILE = mkdtempSync(path.join(tmpdir(), 'demo-check-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (!existsSync(CHROME)) { console.error('找不到 Chrome：' + CHROME + '（可以用环境变量 CHROME 指定路径）'); process.exit(1); }
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE, '--hide-scrollbars', '--no-first-run', '--disable-extensions', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const t = l.find(x => x.type === 'page'); if (t) return t.webSocketDebuggerUrl; } catch {}
    await sleep(200);
  }
  throw new Error('Chrome 没起来');
}

/* 和无头 Chrome 说话的最小封装 */
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map(); this.logs = [];
    this.ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
      if (m.method === 'Runtime.exceptionThrown') this.logs.push(String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
    };
  }
  static async connect(url) { const c = new CDP(url); await new Promise((res, rej) => { c.ws.onopen = res; c.ws.onerror = rej; }); return c; }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.pending.set(id, { res, rej })); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面脚本报错：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async open(url, w, h, scale = 1) {
    this.logs.length = 0;
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false });
    await this.send('Page.navigate', { url });
    await sleep(1500);
  }
  async png(w, h) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    return r.data;
  }
}

const [mode] = process.argv.slice(2);
const cdp = await CDP.connect(await wsUrl());
try {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.open(PAGE, 1200, 800);
  const steps = JSON.parse(await cdp.eval('JSON.stringify(window.DEMO.STEPS.map(function(s){return [s.id, s.frame];}))'));

  if (mode === 'previews') {
    const dir = path.join(ROOT, 'assets', 'previews');
    mkdirSync(dir, { recursive: true });
    for (const [id, frame] of steps) {
      const phone = frame === 'phone', file = path.join(dir, id + '.png');
      if (phone) {
        await cdp.open(`${PAGE}?shot=phone#/${id}`, 390, 844, 2);
        writeFileSync(file, Buffer.from(await cdp.png(390, 844), 'base64'));
      } else {
        // 电脑窗口也放进和手机同样大小的竖版卡片里，总览才是整齐的网格
        const [w, h] = frame === 'wx' ? [772, 580] : [960, 600];
        await cdp.open(`${PAGE}?shot=win#/${id}`, w, h, 2);
        const shot = await cdp.png(w, h);
        const glow = frame === 'wx' ? 'rgba(123,91,184,.30)' : 'rgba(160,69,47,.26)';
        const label = frame === 'wx' ? '企业微信 · 电脑版' : '管理后台 · 电脑';
        const card = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:390px;height:844px;overflow:hidden;background:#14120E}#c{box-sizing:border-box;width:390px;height:844px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:radial-gradient(62% 38% at 50% 45%,${glow},transparent 72%),linear-gradient(180deg,#1D1A16,#14120E)}img{width:358px;display:block;border-radius:5px;box-shadow:0 30px 60px rgba(0,0,0,.6)}p{margin:0;font:500 13px/1 -apple-system,"PingFang SC","Noto Sans SC Local",sans-serif;letter-spacing:.1em;color:rgba(246,243,238,.58)}</style><div id="c"><img src="data:image/png;base64,${shot}"><p>${label}</p></div>`;
        await cdp.open('data:text/html;charset=utf-8,' + encodeURIComponent(card), 390, 844, 2);
        writeFileSync(file, Buffer.from(await cdp.png(390, 844), 'base64'));
      }
      console.log('✓ ' + id + (cdp.logs.length ? '   页面报错：' + cdp.logs.join(' | ') : ''));
    }
    console.log('缩略图已更新：' + dir);
  } else if (mode === 'walkthrough') {
    await cdp.open(`${PAGE}#/buy-today`, 1440, 900);
    console.log(await cdp.eval(await (await import('node:fs/promises')).readFile(path.join(HERE, 'walkthrough.js'), 'utf8')));
    console.log(cdp.logs.length ? '页面脚本报错：\n' + cdp.logs.join('\n') : '（没有脚本报错）');
  } else {
    console.log('用法：node tools/check.mjs previews | walkthrough');
  }
} finally {
  try { cdp.ws.close(); } catch {}
  chrome.kill('SIGKILL');
  await sleep(300);
  rmSync(PROFILE, { recursive: true, force: true });
}
