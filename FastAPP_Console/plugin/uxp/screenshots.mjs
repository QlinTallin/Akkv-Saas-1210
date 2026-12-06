#!/usr/bin/env node
/**
 * 两小只摄影 · PS UXP 面板截图与运行时自检（无 PS 环境下的自动化验证）
 *
 * 为什么用 CDP 而不是 `--dump-dom --window-size`：
 *   Windows 对窗口最小宽度有约束，headless 窗口会被钳到 ~500px，
 *   dump-dom 拿到的视口根本不是 300/320px，无法验证真实面板尺寸。
 *   这里改用 Edge `--remote-debugging-port=0` + CDP：
 *   Emulation.setDeviceMetricsOverride 精确设置视口 → 截图 + 读取自检 JSON，
 *   一套流程同时拿到「像素截图」和「运行时布局证据」。
 *
 * 用法：node screenshots.mjs [--out <截图目录>]
 */
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const panelDir = join(here, 'qtna-panel');
const args = process.argv.slice(2);
const only = args.indexOf('--only') >= 0 ? args[args.indexOf('--only') + 1] : '';
const outDir = args.indexOf('--out') >= 0 ? args[args.indexOf('--out') + 1] : 'D:/Saas(DeepSeek)/发布包/验证截图-0.1.8-PS';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 静态服务 ---------------- */
const server = http.createServer((req, res) => {
  let p = '/';
  try {
    p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (e) {
    res.writeHead(400);
    res.end('bad url');
    return;
  }
  if (p === '/' || p === '') p = '/index.html';
  const abs = join(panelDir, p.replace(/^\/+/, ''));
  if (!abs.startsWith(panelDir)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  try {
    const data = readFileSync(abs);
    res.writeHead(200, { 'content-type': MIME[extname(abs).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404 ' + p);
  }
});

/* ---------------- 极简 CDP 客户端（Node 18+ 自带 WebSocket） ---------------- */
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
      if (msg.id && this.pending.has(msg.id)) {
        const item = this.pending.get(msg.id);
        clearTimeout(item.timer);
        this.pending.delete(msg.id);
        if (msg.error) item.reject(new Error(msg.method + ': ' + JSON.stringify(msg.error)));
        else item.resolve(msg.result);
      }
    });
  }

  send(method, params, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP 超时：' + method));
      }, 25000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  close() {
    try {
      this.ws.close();
    } catch (e) {}
  }
}

function connectWs(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => reject(new Error('WebSocket 连接超时：' + wsUrl)), 15000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('WebSocket 连接失败：' + wsUrl));
    });
  });
}

async function launchEdge() {
  const profile = join(os.tmpdir(), 'qtna-edge-cdp-' + process.pid + '-' + Date.now());
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch (e) {}
  const child = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      'about:blank'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d;
  });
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
    throw new Error('Edge 没有写出 DevToolsActivePort；stderr=' + stderr.slice(0, 500));
  }
  const port = lines[0].trim();
  const wsPath = lines[1].trim();
  const wsUrl = 'ws://127.0.0.1:' + port + wsPath;
  const ws = await connectWs(wsUrl);
  return { child, profile, cdp: new Cdp(ws), wsUrl };
}

/* ---------------- 场景 ---------------- */
const scenes = [
  { id: 'light', theme: 'light', title: '浅色主题 · 320×900', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2 },
  { id: 'dark', theme: 'dark', title: '深色主题 · 320×900', url: '/index.html?mock=1&theme=dark', w: 320, h: 900, dsf: 2 },
  { id: 'narrow', theme: 'light', title: '极端窄档 · 240×400（低于最小宽度的压力测试）', url: '/index.html?mock=1&theme=light', w: 240, h: 400, dsf: 2 },
  { id: 'min', theme: 'dark', title: '最小尺寸 · 300×400（深色）', url: '/index.html?mock=1&theme=dark', w: 300, h: 400, dsf: 2 },
  { id: 'dsf125', theme: 'light', title: '125% 显示缩放模拟 · 320×900（DSF 1.25）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 1.25 },
  { id: 'settings', file: '06-设置浮层-320x900.png', theme: 'light', title: '设置浮层 · 320×900（地址/通道/主题/刷新间隔 + 高级信息展开）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, settings: true },
  { id: 'settings-min', file: '06b-设置浮层-300x400.png', theme: 'dark', title: '设置浮层 · 300×400 深色（最小尺寸压力测试）', url: '/index.html?mock=1&theme=dark', w: 300, h: 400, dsf: 2, settings: true },
  { id: 'plan-full', file: '11-计划图有图-320x900.png', theme: 'light', title: '拍摄计划图 · 有图（两列缩略图 + 文字要点）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, plan: 'full' },
  { id: 'plan-viewer', file: '12-计划图放大浮层-320x900.png', theme: 'light', title: '拍摄计划图 · 点击放大浮层（可左右切换 / Esc 关闭）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, plan: 'viewer' },
  { id: 'plan-empty', file: '13-计划图空态-320x900.png', theme: 'light', title: '拍摄计划图 · 空态（这单没有上传计划图）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, plan: 'empty' },
  { id: 'idle', file: '07-空闲10秒-无DOM变更.png', theme: 'light', title: '空闲 10 秒 · DOM 变更次数应 = 0', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, idle: true, waitMs: 15600 },
  { id: 'hud', file: '08-HUD-抖不抖计数器.png', theme: 'light', title: 'HUD · 连续 10 秒 layoutRuns / domMut 应为 0', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, idle: true, hud: true, waitMs: 17600 },
  { id: 'recent7', file: '09-近7天视图.png', theme: 'light', title: '近 7 天视图 · 区间 [今天-6, 今天]（含今天）', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, view: 'recent7' },
  { id: 'dateflow', file: '10-日期清空回落今天.png', theme: 'light', title: '日期输入 → 清空 → 回落「今天」', url: '/index.html?mock=1&theme=light', w: 320, h: 900, dsf: 2, dateflow: true }
];

async function capture(edgeCtx, scene, baseUrl) {
  const { cdp } = edgeCtx;
  const file = join(outDir, scene.file || ('0' + (scenes.indexOf(scene) + 1) + '-' + scene.id + '-' + scene.w + 'x' + scene.h + '.png'));
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const S = sessionId;

  await cdp.send('Page.enable', {}, S);
  await cdp.send('Runtime.enable', {}, S);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: scene.w, height: scene.h, deviceScaleFactor: scene.dsf || 2, mobile: false }, S);
  await cdp.send('Page.navigate', { url: baseUrl + scene.url }, S);

  for (let i = 0; i < 100; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, S);
    if (r.result && r.result.value === 'complete') break;
    await sleep(100);
  }
  if (scene.view) {
    const segId = scene.view === 'recent7' ? 'segRecent' : 'seg' + scene.view.charAt(0).toUpperCase() + scene.view.slice(1);
    await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("' + segId + '").click()' }, S);
    await sleep(900); /* 等这次视图切换的 mock 列表（150ms）+ 渲染完成 */
  }
  if (scene.dateflow) {
    await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("segDate").click()' }, S);
    await sleep(600);
    await cdp.send('Runtime.evaluate', { expression: 'var d=document.getElementById("dateInput");d.value="";document.getElementById("dateGo").click()' }, S);
    await sleep(1400);
  }
  if (scene.hud) {
    await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("hudBtn").click()' }, S);
    await sleep(300); /* 先打开 HUD，再进入 10 秒空闲测量窗口 */
  }
  if (scene.settings) {
    await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("settingsBtn").click()' }, S);
    await sleep(500); /* 等设置浮层打开、表单回填 */
    await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("advToggle").click()' }, S);
    await sleep(300); /* 展开高级信息（默认折叠） */
  }
  if (scene.plan) {
    /* mock 订单列表是异步拉的：先等列表出现再点，否则点击会落空、被自动选中覆盖 */
    for (let i = 0; i < 40; i++) {
      const r = await cdp.send('Runtime.evaluate', { expression: 'document.querySelectorAll(".orderitem").length', returnByValue: true }, S);
      if (r.result && r.result.value > 0) break;
      await sleep(150);
    }
    /* default mock-1（周亦然）带 3 张计划图；mock-2 没有计划图 → 空态。
       自动选中可能已经落在 mock-1 上，直接点它会触发「再点一次取消选中」，
       所以先点另一单把选择切走，再点目标单，保证结果确定。 */
    const targetId = scene.plan === 'empty' ? 'mock-2' : 'mock-1';
    const firstId = targetId === 'mock-1' ? 'mock-3' : 'mock-1';
    const clickOrder = async (id) => {
      await cdp.send('Runtime.evaluate', {
        expression: 'var it=document.querySelector(".orderitem[data-id=\\"' + id + '\\"] .order");if(it){it.click();true}else false'
      }, S);
    };
    await clickOrder(firstId);
    await sleep(300);
    await clickOrder(targetId);
    await sleep(900); /* 等详情 mock（90ms）+ 计划图渲染 + 布局 */
    if (scene.plan !== 'empty') {
      for (let i = 0; i < 20; i++) {
        const r = await cdp.send('Runtime.evaluate', { expression: 'document.querySelectorAll("#planList .plantile").length', returnByValue: true }, S);
        if (r.result && r.result.value > 0) break;
        await sleep(150);
      }
    }
    if (scene.plan === 'viewer') {
      await cdp.send('Runtime.evaluate', { expression: 'var t=document.querySelector("#planList .plantile");if(t){t.click();true}else false' }, S);
      await sleep(600); /* 等放大浮层打开 */
    }
  }
  await sleep(scene.waitMs || 4300); /* mock 自检 1200/2400/3400ms；idle 场景额外等 10s MutationObserver */

  const expr =
    '(function(){' +
    'if(window.__qtnaSelfCheck){try{window.__qtnaSelfCheck();}catch(e){}}' +
    'var el=document.getElementById("selfcheck");' +
    'var ids=["app","main","docCard","splitRow","needsCard","planCard","needsList","planList","ordersCard","orderList","statusText","docMatch"];' +
    'var rects={};' +
    'for(var i=0;i<ids.length;i++){var e=document.getElementById(ids[i]);if(!e)continue;var r=e.getBoundingClientRect();rects[ids[i]]={top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)};}' +
    'var segs=document.querySelectorAll(".seg");var segRects=[];for(var s=0;s<segs.length;s++){var sr=segs[s].getBoundingClientRect();segRects.push({id:segs[s].id,left:Math.round(sr.left),right:Math.round(sr.right),width:Math.round(sr.width)});}' +
    'var sp=document.getElementById("settingsPanel"),sb=document.getElementById("settingsBody"),adv=document.getElementById("advBox"),rs=document.getElementById("testConnResult");var settings={visible:!!sp&&!sp.hidden&&sp.getBoundingClientRect().height>0,advOpen:!!(adv&&!adv.hidden),host:(document.getElementById("setHost")||{value:""}).value||"",port:(document.getElementById("setPort")||{value:""}).value||"",dir:(document.getElementById("setFileDir")||{value:""}).value||"",result:rs?String(rs.textContent||""):"",channel:(document.getElementById("advChannel")||{textContent:""}).textContent||"",lastOk:(document.getElementById("advLastOk")||{textContent:""}).textContent||"",trial:[document.getElementById("advTrialFetch"),document.getElementById("advTrialXhr"),document.getElementById("advTrialUxp")].map(function(x){return x?String(x.textContent||""):"";}),panelOverflow:sp?sp.scrollWidth-sp.clientWidth:-1,bodyOverflow:sb?sb.scrollWidth-sb.clientWidth:-1,setoptCount:document.querySelectorAll(".setopt").length};' +
    'var th=document.getElementById("docThumb"),ti=document.getElementById("thumbImg"),tn=document.getElementById("thumbNote");var thumbDom={h:th?Math.round(th.getBoundingClientRect().height):0,w:th?Math.round(th.getBoundingClientRect().width):0,imgSrc:ti?String(ti.getAttribute("src")||"").slice(0,60):"",imgDisplay:ti?String(ti.style.display||""):"",note:tn?String(tn.textContent||""):""};' +
    'var pl=document.getElementById("planList"),pc=document.getElementById("planCard"),pn=document.getElementById("planNote"),pv=document.getElementById("planViewer"),pImg=document.getElementById("planViewerImg"),pCount=document.getElementById("planViewerCount"),split=document.getElementById("splitRow");var emptyT=pl?pl.querySelector(".emptytitle"):null;var plan={visible:!!pl&&pl.getBoundingClientRect().height>0,tiles:pl?pl.querySelectorAll(".plantile").length:0,imgs:pl?pl.querySelectorAll(".planimg").length:0,note:pn?String(pn.textContent||""):"",noteShown:!!pn&&!pn.hidden,empty:emptyT?String(emptyT.textContent||""):"",viewerVisible:!!pv&&!pv.hidden&&pv.getBoundingClientRect().height>0,viewerCount:pCount?String(pCount.textContent||""):"",viewerImgLen:pImg?String(pImg.getAttribute("src")||"").length:0,orient:split?String(split.getAttribute("data-orient")||""):"",overflow:pl?pl.scrollWidth-pl.clientWidth:-1,cardH:pc?Math.round(pc.getBoundingClientRect().height):0,splitH:split?Math.round(split.getBoundingClientRect().height):0,rowCount:pl?pl.querySelectorAll(".planrow").length:0};' +
    'var hud=(typeof window.__qtnaHud==="function")?window.__qtnaHud():(window.__qtnaHud||null);var mEl=document.getElementById("main"),nt=document.getElementById("notice"),lc=document.getElementById("needsCard"),oc=document.getElementById("ordersCard");var dbg={settingsPanel:sp?{h:Math.round(sp.getBoundingClientRect().height),hidden:sp.hidden,over:sp.scrollWidth-sp.clientWidth}:null,notice:nt?{h:Math.round(nt.getBoundingClientRect().height),hidden:nt.hidden}:null,cards:{needsStyle:lc?lc.style.height:"",planStyle:pc?pc.style.height:"",ordersStyle:oc?oc.style.height:"",needsH:lc?Math.round(lc.getBoundingClientRect().height):0,planH:pc?Math.round(pc.getBoundingClientRect().height):0,ordersH:oc?Math.round(oc.getBoundingClientRect().height):0},mainScroll:mEl?{sh:mEl.scrollHeight,ch:mEl.clientHeight}:null};' +
    'return JSON.stringify({selfcheck: el?el.textContent:null, rects: rects, segRects: segRects, settings: settings, plan: plan, dbg: dbg, thumbDom: thumbDom, idle: window.__qtnaIdle||null, hud: hud, viewport:{width:window.innerWidth,height:window.innerHeight}, theme: document.documentElement.getAttribute("data-theme"), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth});' +
    '})()';
  const evalRes = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, S);
  const payload = JSON.parse(evalRes.result.value);

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, S);
  writeFileSync(file, Buffer.from(shot.data, 'base64'));

  await cdp.send('Target.closeTarget', { targetId });

  let selfcheck = null;
  if (payload.selfcheck) {
    try {
      selfcheck = JSON.parse(payload.selfcheck);
    } catch (e) {
      selfcheck = { parseError: e.message, raw: String(payload.selfcheck).slice(0, 500) };
    }
  }
  return { file, selfcheck, rects: payload.rects, segRects: payload.segRects, settings: payload.settings, plan: payload.plan, dbg: payload.dbg, thumbDom: payload.thumbDom, idle: payload.idle, hud: payload.hud, viewport: payload.viewport, domTheme: payload.theme, overflowX: payload.overflowX };
}

function pngSize(absPath) {
  const buf = readFileSync(absPath);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function main() {
  if (!existsSync(EDGE)) {
    console.error('找不到 Edge：' + EDGE);
    process.exit(2);
  }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  console.log('静态服务：' + baseUrl + ' → ' + panelDir);

  const edgeCtx = await launchEdge();
  console.log('Edge headless 已启动：' + edgeCtx.wsUrl);

  const report = { panelDir, edge: EDGE, mode: 'mock', method: 'CDP Emulation.setDeviceMetricsOverride', generatedAt: new Date().toISOString(), baseUrl, shots: [] };
  let failures = 0;

  const runScenes = only ? scenes.filter((s) => s.id === only) : scenes;
  for (const scene of runScenes) {
    const r = await capture(edgeCtx, scene, baseUrl);
    const dsf = scene.dsf || 2;
    const expectPixels = { width: Math.round(scene.w * dsf), height: Math.round(scene.h * dsf) };
    const entry = { ...scene, ...r, expectPixels };
    const px = pngSize(r.file);
    entry.pixels = px;
    entry.bytes = statSync(r.file).size;
    entry.pixelsMatch = !!px && px.width === expectPixels.width && px.height === expectPixels.height;
    entry.nonTrivial = entry.bytes > 20000;
    if (!entry.pixelsMatch) failures++;
    if (!entry.nonTrivial) failures++;

    const problems = [];
    const sc = r.selfcheck;
    if (!sc || sc.parseError) {
      problems.push('自检 JSON 读取失败：' + (sc && sc.parseError ? sc.parseError : '未生成'));
      failures++;
    } else {
      entry.checks = {
        selfCheckOk: sc.ok === true,
        noIssues: Array.isArray(sc.issues) && sc.issues.length === 0,
        theme: sc.theme === scene.theme && r.domTheme === scene.theme,
        viewportExact: sc.layout && sc.layout.viewport && sc.layout.viewport.width === scene.w && sc.layout.viewport.height === scene.h,
        orders: sc.counts && sc.counts.orders >= 3,
        needsMessages: sc.counts && sc.counts.needsMessages >= 1,
        customerHighlight: sc.counts && sc.counts.customerMessages >= 1,
        highlightUnique: sc.counts && sc.counts.highlightBlocks === 1,
        noHOverflow: r.overflowX <= 1 && !(sc.layout && sc.layout.page && sc.layout.page.scrollWidth > sc.layout.page.clientWidth + 1),
        noClip: !(sc.issues || []).some((t) => t.indexOf('裁切') >= 0),
        minButton: !!(sc.typography && sc.typography.minButtonHeight >= 23.5),
        minFont: !!(sc.typography && sc.typography.minFontSize >= 11),
        version: sc.version === '0.1.8',
        thumb: scene.w >= 320 ? !!(sc.thumb && sc.thumb.visible) : !!(sc.thumb !== undefined),
        thumbImg: scene.w >= 320 ? !!(sc.thumb && sc.thumb.imgVisible && sc.thumb.srcLen > 20) : true,
        idleDone: scene.idle ? !!(sc.idle && sc.idle.done) : true,
        idleMutations: scene.idle ? !!(sc.idle && sc.idle.count === 0) : true,
        hudIdle: scene.hud ? !!(r.hud && r.hud.layout10s === 0 && r.hud.domMut10s === 0 && r.hud.poll10s >= 1) : true,
        compatIcons: !!(sc.compat && Array.isArray(sc.compat.iconSizes) && sc.compat.iconSizes.length === 3 && sc.compat.iconSizes.every((x) => x === '32x32')),
        iconTextUnclipped: !!(sc.compat && sc.compat.iconSizes && sc.compat.iconSizes.length === 3),
        compatBrand: !!(sc.compat && sc.compat.brandNameHeight > 0 && sc.compat.brandNameHeight <= 20 && sc.compat.brandNameWidth >= 40),
        compatCards: !!(sc.compat && Array.isArray(sc.compat.cardHeights) && sc.compat.cardHeights.length === 4 && sc.compat.cardHeights.every((x) => parseInt(x.split('x')[1], 10) > 20)),
        compatBodyFont: !!(sc.compat && sc.compat.bodyFontSize === 12),
        segFit: (r.segRects || []).length === 4 && (r.segRects || []).every((x) => x.width >= 20 && x.right <= scene.w + 0.5),
        integerLayout: !!(sc.layout && typeof sc.layout.fractionalRects === 'number' && sc.layout.fractionalRects === 0),
        viewFilter: !!(sc.viewFilter && sc.viewFilter.pass === true),
        viewOk: scene.view ? sc.view === scene.view : true,
        dateFallback: scene.dateflow ? sc.view === 'today' : true
      };
      if (scene.settings) {
        entry.settings = r.settings;
        entry.checks.settingsVisible = !!(r.settings && r.settings.visible);
        entry.checks.settingsAdvanced = !!(r.settings && r.settings.advOpen && r.settings.channel && r.settings.lastOk && r.settings.trial.every((t) => t.length > 4));
        entry.checks.settingsForm = !!(r.settings && r.settings.host === '127.0.0.1' && r.settings.port === '17321' && r.settings.dir.length > 0);
        entry.checks.settingsNoClip = !!(r.settings && r.settings.panelOverflow <= 1 && r.settings.bodyOverflow <= 1);
        entry.checks.settingsChoices = !!(r.settings && r.settings.setoptCount === 9);
        entry.checks.settingsSelfcheck = !!(sc.settings && sc.settings.panelOpen === true && sc.settings.advancedOpen === true);
      }
      if (scene.plan) {
        entry.plan = r.plan;
        entry.checks.planVisible = !!(r.plan && r.plan.visible && r.plan.cardH > 24);
        entry.checks.planNoClip = !!(r.plan && r.plan.overflow <= 1 && sc.plan && sc.plan.overflowX <= 1);
        entry.checks.planSelfcheck = !!(sc.plan && typeof sc.plan.files === 'number');
        if (scene.plan === 'empty') {
          entry.checks.planEmpty = !!(r.plan && r.plan.tiles === 0 && r.plan.empty.indexOf('这单没有上传计划图') >= 0);
          entry.checks.planOrient = !!(r.plan && r.plan.orient === 'row');
        } else {
          entry.checks.planTiles = !!(r.plan && r.plan.tiles === 3 && r.plan.imgs === 3);
          entry.checks.planTwoCols = !!(r.plan && r.plan.rowCount === 2 && r.plan.orient === 'row');
          entry.checks.planNote = !!(r.plan && r.plan.noteShown && r.plan.note.length > 8);
        }
        if (scene.plan === 'viewer') {
          entry.checks.planViewer = !!(r.plan && r.plan.viewerVisible && r.plan.viewerImgLen > 20 && /^\d+ \/ \d+$/.test(r.plan.viewerCount));
        }
      }
      entry.failedChecks = Object.keys(entry.checks).filter((k) => !entry.checks[k]);
      if (entry.failedChecks.length) failures++;
      if (sc.issues && sc.issues.length) problems.push('自检问题：' + sc.issues.join('；'));
    }
    if (!entry.pixelsMatch) problems.push('截图像素 ' + (px ? px.width + '×' + px.height : '?') + ' ≠ ' + expectPixels.width + '×' + expectPixels.height);
    if (!entry.nonTrivial) problems.push('截图疑似空白（' + entry.bytes + ' 字节）');

    report.shots.push(entry);

    console.log('\n▸ ' + scene.title);
    console.log('  截图：' + r.file + '（' + (px ? px.width + '×' + px.height : '?') + '，' + (entry.bytes / 1024).toFixed(1) + ' KB）');
    console.log('  视口：' + r.viewport.width + '×' + r.viewport.height + '，横向溢出=' + r.overflowX + 'px');
    console.log('  卡片位置：' + ['docCard', 'needsCard', 'planCard', 'ordersCard'].map((k) => k + '=' + (r.rects[k] ? r.rects[k].top + '→' + r.rects[k].bottom : '?')).join('，'));
    if (scene.plan && r.plan) {
      console.log('  计划区：orient=' + r.plan.orient + '，缩略图=' + r.plan.tiles + ' 张（' + r.plan.rowCount + ' 行），卡高=' + r.plan.cardH + '，溢出=' + r.plan.overflow + '，浮层=' + r.plan.viewerVisible + '，空态=' + (r.plan.empty || '—'));
      console.log('  计划要点：' + (r.plan.note || '—'));
      console.log('  [plan] ' + JSON.stringify(r.plan));
    }
    if (scene.settings && r.settings) {
      console.log('  设置浮层：visible=' + r.settings.visible + '，高级信息展开=' + r.settings.advOpen + '，通道=' + r.settings.channel);
      console.log('  表单：host=' + r.settings.host + '，port=' + r.settings.port + '，目录=' + r.settings.dir + '，横向溢出=' + r.settings.panelOverflow + '/' + r.settings.bodyOverflow);
      console.log('  高级信息：' + r.settings.lastOk + ' ｜ ' + r.settings.trial.join(' ｜ '));
      console.log('  [debug] ' + JSON.stringify(r.dbg));
    }
    if (sc && !sc.parseError) {
      console.log('  自检：ok=' + sc.ok + '，状态行=' + sc.statusText);
      console.log('  渲染：订单 ' + sc.counts.orders + ' 单（展开 ' + sc.counts.expandedOrders + '），需求 ' + sc.counts.needsMessages + ' 条（客户 ' + sc.counts.customerMessages + ' / 工作室 ' + sc.counts.studioMessages + '），徽标 ' + sc.counts.badges + '，高亮块 ' + sc.counts.highlightBlocks);
      if (sc.viewFilter) console.log('  视图区间：view=' + sc.view + '，今天=' + sc.viewFilter.today + ' 单，近7天=' + sc.viewFilter.recent7 + ' 单，全部=' + sc.viewFilter.all + ' 单；range=' + JSON.stringify(sc.viewFilter.range) + '，pass=' + sc.viewFilter.pass);
      console.log('  滚动区：需求可视高 ' + (sc.layout.needs ? sc.layout.needs.clientHeight : '?') + 'px（内容高 ' + (sc.layout.needs ? sc.layout.needs.scrollHeight : '?') + '），订单可视高 ' + (sc.layout.orders ? sc.layout.orders.clientHeight : '?') + 'px（内容高 ' + (sc.layout.orders ? sc.layout.orders.scrollHeight : '?') + '）');
      console.log('  排版：最矮按钮 ' + sc.typography.minButtonHeight + 'px，最小字号 ' + sc.typography.minFontSize + 'px');
      console.log('  缩略图：' + JSON.stringify(r.thumbDom || null));
      if (scene.hud) console.log('  HUD：layoutRuns=' + (r.hud ? r.hud.layoutRuns : '?') + '（10s ' + (r.hud ? r.hud.layout10s : '?') + '），domMut=' + (r.hud ? r.hud.domMut : '?') + '（10s ' + (r.hud ? r.hud.domMut10s : '?') + '），poll=' + (r.hud ? r.hud.poll : '?') + '（10s ' + (r.hud ? r.hud.poll10s : '?') + '）');
      if (scene.idle) console.log('  空闲探针：done=' + (r.idle ? r.idle.done : '?') + '，10s 内 DOM 变更=' + (r.idle ? r.idle.count : '?') + ' 次（要求 0），实测窗口 ' + (r.idle ? r.idle.elapsedMs : '?') + 'ms');
      console.log('  检查项：' + Object.keys(entry.checks).map((k) => (entry.checks[k] ? '✓' : '✗') + k).join(' '));
    }
    if (problems.length) console.log('  ✗ ' + problems.join('；'));
  }

  try {
    await edgeCtx.cdp.send('Browser.close');
  } catch (e) {}
  edgeCtx.cdp.close();
  try {
    edgeCtx.child.kill();
  } catch (e) {}
  try {
    rmSync(edgeCtx.profile, { recursive: true, force: true });
  } catch (e) {}
  server.close();

  report.failures = failures;
  writeFileSync(join(outDir, '截图与运行时自检报告.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('\n' + '='.repeat(64));
  console.log(failures === 0 ? '✅ 截图与运行时自检全部通过' : '❌ 有 ' + failures + ' 项失败');
  console.log('报告：' + join(outDir, '截图与运行时自检报告.json'));
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('运行失败：' + (e && e.stack ? e.stack : e));
  try {
    server.close();
  } catch (err) {}
  process.exit(1);
});
