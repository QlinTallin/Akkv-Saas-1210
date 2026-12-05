#!/usr/bin/env node
/**
 * 两小只摄影 · PS UXP 面板 改前/改后 2× 放大对比图（开发用工具，不进 zip）
 *
 * 为什么需要它：用户反馈面板在 PS 2025 里「文字/边缘有锯齿」。本机没有 PS，
 * 用 Edge 以 deviceScaleFactor=1.25 渲染（模拟 Windows 125% 显示缩放下的 PS 面板），
 * 再用 CDP Page.captureScreenshot 的 clip+scale 把同一块区域放大 2 倍，
 * 改前（0.1.0）与改后（0.1.1）并排，肉眼可对比像素级差别。
 *
 * 用法：
 *   node compare-zoom.mjs capture before D:/.../验证截图-0.1.1-PS/_before
 *   node compare-zoom.mjs capture after  D:/.../验证截图-0.1.1-PS/_after
 *   node compare-zoom.mjs compose D:/.../验证截图-0.1.1-PS/05-改前改后2倍放大对比.png \
 *        D:/.../验证截图-0.1.1-PS/_before D:/.../验证截图-0.1.1-PS/_after
 */
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const panelDir = join(here, 'qtna-panel');
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 静态服务 ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = '/';
  try {
    p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (e) {
    res.writeHead(400);
    return res.end('bad url');
  }
  if (p === '/') p = '/index.html';
  const abs = join(panelDir, p.replace(/^\/+/, ''));
  if (!abs.startsWith(panelDir)) {
    res.writeHead(403);
    return res.end('forbidden');
  }
  let data = null;
  try {
    data = readFileSync(abs);
  } catch (e) {
    res.writeHead(404);
    return res.end('404');
  }
  res.writeHead(200, { 'content-type': MIME[extname(abs).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(data);
});

/* ---------------- CDP ---------------- */
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch (e) {
        return;
      }
      const item = msg.id && this.pending.get(msg.id);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(msg.id);
      if (msg.error) item.reject(new Error(msg.method + ': ' + JSON.stringify(msg.error)));
      else item.resolve(msg.result);
    });
  }
  send(method, params, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP 超时：' + method));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params: params || {}, sessionId }));
    });
  }
  close() {
    try {
      this.ws.close();
    } catch (e) {}
  }
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => reject(new Error('WebSocket 超时')), 15000);
    ws.addEventListener('open', () => {
      clearTimeout(t);
      resolve(ws);
    });
    ws.addEventListener('error', () => {
      clearTimeout(t);
      reject(new Error('WebSocket 失败'));
    });
  });
}

async function launchEdge() {
  const profile = join(os.tmpdir(), 'qtna-cmp-' + process.pid + '-' + Date.now());
  const child = spawn(
    EDGE,
    ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const portFile = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 25000;
  let lines = [];
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      try {
        lines = readFileSync(portFile, 'utf8').split(/\r?\n/);
      } catch (e) {
        lines = [];
      }
      if (lines.length >= 2 && lines[0].trim() && lines[1].trim()) break;
    }
    await sleep(100);
  }
  if (lines.length < 2) {
    try {
      child.kill('SIGKILL');
    } catch (e) {}
    throw new Error('Edge 没有写出 DevToolsActivePort；' + stderr.slice(0, 300));
  }
  const ws = await connectWs('ws://127.0.0.1:' + lines[0].trim() + lines[1].trim());
  return { child, profile, cdp: new Cdp(ws) };
}

async function shutdown(ctx) {
  try {
    await ctx.cdp.send('Browser.close');
  } catch (e) {}
  ctx.cdp.close();
  try {
    ctx.child.kill();
  } catch (e) {}
  try {
    rmSync(ctx.profile, { recursive: true, force: true });
  } catch (e) {}
}

async function openScene(ctx, baseUrl, scene) {
  const { cdp } = ctx;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const S = sessionId;
  await cdp.send('Page.enable', {}, S);
  await cdp.send('Runtime.enable', {}, S);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: scene.w, height: scene.h, deviceScaleFactor: scene.dsf, mobile: false },
    S
  );
  await cdp.send('Page.navigate', { url: baseUrl + '/index.html?mock=1' + (scene.theme === 'dark' ? '&theme=dark' : '') }, S);
  for (let i = 0; i < 100; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, S);
    if (r.result && r.result.value === 'complete') break;
    await sleep(100);
  }
  await sleep(4300); /* 等 mock 数据、自检和布局稳定 */
  return { targetId, sessionId: S };
}

const REGIONS = {
  320: [
    { id: 'views', sel: '.views', h: 40 },
    { id: 'needs', sel: '#needsCard', h: 120 },
    { id: 'orders', sel: '#ordersCard', h: 150 }
  ],
  240: [
    { id: 'views', sel: '.views', h: 40 },
    { id: 'orders', sel: '#ordersCard', h: 110 }
  ]
};

async function captureStage(stage, outDir) {
  mkdirSync(outDir, { recursive: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const ctx = await launchEdge();
  const out = { stage, at: new Date().toISOString(), edge: EDGE, note: 'deviceScaleFactor=1.25 模拟 Windows 125% 缩放；clip.scale=2 即 2 倍放大', scenes: [] };
  const scenes = [
    { w: 320, h: 900, dsf: 1.25, theme: 'light', tag: '320' },
    { w: 240, h: 400, dsf: 1.25, theme: 'light', tag: '240' }
  ];
  for (const scene of scenes) {
    const tab = await openScene(ctx, baseUrl, scene);
    const S = tab.sessionId;
    const entry = { ...scene, crops: [] };
    for (const region of REGIONS[scene.w] || []) {
      const expr =
        '(function(){var e=document.querySelector("' + region.sel + '");if(!e)return null;var r=e.getBoundingClientRect();' +
        'return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height,vh:window.innerHeight});})()';
      const res = await ctx.cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, S);
      if (!res.result || !res.result.value) continue;
      const rect = JSON.parse(res.result.value);
      const clip = {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(Math.min(rect.w, scene.w - rect.x)),
        height: Math.round(Math.min(region.h, rect.vh - rect.y)),
        scale: 2
      };
      if (clip.width <= 0 || clip.height <= 0) continue;
      const shot = await ctx.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip }, S);
      const file = join(outDir, stage + '-' + scene.tag + '-' + region.id + '.png');
      writeFileSync(file, Buffer.from(shot.data, 'base64'));
      entry.crops.push({ id: region.id, sel: region.sel, rect: { x: clip.x, y: clip.y, w: clip.width, h: clip.height }, file });
      console.log('  已截：' + file + '（' + clip.width * 2 + '×' + clip.height * 2 + '，2× 放大）');
    }
    out.scenes.push(entry);
    await ctx.cdp.send('Target.closeTarget', { targetId: tab.targetId });
  }
  await shutdown(ctx);
  server.close();
  writeFileSync(join(outDir, 'crops.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log('对比素材已保存到：' + outDir);
  return out;
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const ROW_TITLES = {
  '320:views': '分段控件（320 宽，含右侧「日期」按钮）',
  '320:needs': '客户需求卡（320 宽，主色竖条 + 客户消息）',
  '320:orders': '订单卡（320 宽，圆角、1px 描边、徽标与文字）',
  '240:views': '分段控件（240 宽极端档）',
  '240:orders': '订单卡（240 宽极端档）'
};

async function compose(outPng, beforeDir, afterDir) {
  const beforeJson = JSON.parse(readFileSync(join(beforeDir, 'crops.json'), 'utf8'));
  const afterJson = JSON.parse(readFileSync(join(afterDir, 'crops.json'), 'utf8'));
  const rows = [];
  for (const scene of beforeJson.scenes) {
    for (const crop of scene.crops) {
      const key = scene.w + ':' + crop.id;
      const afterFile = join(afterDir, afterJson.stage + '-' + scene.tag + '-' + crop.id + '.png');
      if (!existsSync(crop.file) || !existsSync(afterFile)) continue;
      rows.push({
        title: ROW_TITLES[key] || key,
        before: 'data:image/png;base64,' + readFileSync(crop.file).toString('base64'),
        after: 'data:image/png;base64,' + readFileSync(afterFile).toString('base64')
      });
    }
  }
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:#1b1b1b;color:#eee;font-family:"Segoe UI","Microsoft YaHei",sans-serif;}
  .page{padding:20px 24px;}
  h1{font-size:18px;margin:0 0 4px;font-weight:700;}
  .sub{font-size:12px;color:#b9b9b9;margin-bottom:16px;line-height:1.6;}
  .row{margin-bottom:18px;border:1px solid #3a3a3a;border-radius:8px;padding:10px 12px;background:#242424;}
  .rtitle{font-size:13px;font-weight:600;margin-bottom:8px;}
  .pair{display:flex;gap:16px;align-items:flex-start;}
  .panel{flex:0 0 auto;}
  .cap{font-size:11px;color:#c9c9c9;margin-bottom:4px;}
  .cap b{color:#ff9db8;}
  img{display:block;image-rendering:pixelated;border:1px solid #4a4a4a;}
  </style></head><body><div class="page">
  <h1>两小只摄影 · PS 面板 0.1.0 → 0.1.1 像素级对比（2× 放大）</h1>
  <div class="sub">两侧都是 Chromium 以 deviceScaleFactor=1.25 渲染（模拟 Windows 125% 显示缩放下的 Photoshop 面板），同一元素、同一区域，用 CDP clip scale=2 放大 2 倍后并排。<br>
  左边 0.1.0：行高/卡片高度存在小数（1.35/1.3 比例行高 + flex 分数分配），1.25 缩放下容易出现半像素边缘与发虚文字；右边 0.1.1：整数行高（15/16/17px）+ JS 整数像素分配卡片高度 + 去掉 transform/0.5px。</div>
  ${rows
    .map(
      (r) => `<div class="row"><div class="rtitle">${esc(r.title)}</div><div class="pair">
      <div class="panel"><div class="cap"><b>改前 0.1.0</b></div><img src="${r.before}"></div>
      <div class="panel"><div class="cap"><b>改后 0.1.1</b></div><img src="${r.after}"></div>
      </div></div>`
    )
    .join('')}
  </div></body></html>`;
  const htmlPath = join(dirname(outPng), '_compare.html');
  writeFileSync(htmlPath, html, 'utf8');

  const ctx = await launchEdge();
  const { cdp } = ctx;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const S = sessionId;
  await cdp.send('Page.enable', {}, S);
  await cdp.send('Runtime.enable', {}, S);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 900, deviceScaleFactor: 2, mobile: false }, S);
  await cdp.send('Page.navigate', { url: pathToFileURL(htmlPath).href }, S);
  for (let i = 0; i < 100; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, S);
    if (r.result && r.result.value === 'complete') break;
    await sleep(100);
  }
  await sleep(400);
  const sizeEval = await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify({w:document.body.scrollWidth,h:document.body.scrollHeight})', returnByValue: true }, S);
  const size = JSON.parse(sizeEval.result.value);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 2 }
  }, S);
  writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  await cdp.send('Target.closeTarget', { targetId });
  await shutdown(ctx);
  console.log('对比图已生成：' + outPng + '（' + size.w * 2 + '×' + size.h * 2 + '）');
}

const mode = process.argv[2];
if (!existsSync(EDGE)) {
  console.error('找不到 Edge：' + EDGE);
  process.exit(2);
}
try {
  if (mode === 'capture') {
    await captureStage(process.argv[3] || 'before', process.argv[4] || join(here, '_compare-before'));
    process.exit(0);
  } else if (mode === 'compose') {
    await compose(process.argv[3], process.argv[4], process.argv[5]);
    process.exit(0);
  } else {
    console.error('用法：node compare-zoom.mjs capture before|after <输出目录> | compose <输出png> <beforeDir> <afterDir>');
    process.exit(2);
  }
} catch (e) {
  console.error('失败：' + (e && e.stack ? e.stack : e));
  try {
    server.close();
  } catch (err) {}
  process.exit(1);
}
