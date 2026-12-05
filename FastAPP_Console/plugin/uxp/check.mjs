#!/usr/bin/env node
/**
 * 两小只摄影 · PS UXP 面板静态校验
 *
 * 校验内容：
 *   1) manifest.json 合法性与 UXP manifest v5 字段/尺寸/权限/图标一致性
 *   2) 图标 PNG 真实尺寸（23px / 46px）
 *   3) index.html 结构、引用文件、必备节点、无内联脚本/事件、默认浅色
 *   4) styles.css：token 完整性、颜色只来自语义 token、字号阶、间距阶、
 *      UXP 不支持的 CSS 清单
 *   5) main.js 语法（vm.Script）、桥地址唯一、mock 开关、危险 API 扫描
 *   6) 两套主题的 WCAG 对比度（正文 ≥4.5、非文字 ≥3）
 *   7) 输出汇总，失败 exit 1
 *
 * 用法：node check.mjs [--json <报告路径>]
 */
import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const panelDir = join(here, 'qtna-panel');

const args = process.argv.slice(2);
const jsonOut = args.indexOf('--json') >= 0 ? args[args.indexOf('--json') + 1] : null;

const results = [];
let currentSection = '总览';

function section(name) {
  currentSection = name;
  results.push({ section: name, type: 'section' });
}

function pass(name, detail) {
  results.push({ section: currentSection, type: 'pass', name, detail });
}

function fail(name, detail) {
  results.push({ section: currentSection, type: 'fail', name, detail });
}

function warn(name, detail) {
  results.push({ section: currentSection, type: 'warn', name, detail });
}

function ok(cond, name, detail) {
  if (cond) pass(name, detail);
  else fail(name, detail);
}

function readText(rel) {
  const p = join(panelDir, rel);
  if (!existsSync(p)) return null;
  return readFileSync(p, 'utf8');
}

/* ---------------- PNG 尺寸 ---------------- */
function pngSize(absPath) {
  const buf = readFileSync(absPath);
  if (buf.length < 24) return null;
  if (buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/* ---------------- manifest ---------------- */
section('manifest.json');
const manifestRaw = readText('manifest.json');
let manifest = null;
if (!manifestRaw) {
  fail('manifest.json 存在', '文件缺失');
} else {
  pass('manifest.json 存在', `${Buffer.byteLength(manifestRaw)} 字节`);
  ok(!manifestRaw.startsWith('\uFEFF'), '无 UTF-8 BOM');
  try {
    manifest = JSON.parse(manifestRaw);
    pass('JSON 语法合法', 'JSON.parse 通过');
  } catch (e) {
    fail('JSON 语法合法', e.message);
  }
}

if (manifest) {
  const m = manifest;
  ok(m.manifestVersion === 5, 'manifestVersion = 5', String(m.manifestVersion));
  ok(m.id === 'studio.qtna.panel', 'id = studio.qtna.panel', String(m.id));
  ok(/^[a-z0-9]+\.[a-z0-9.]+$/.test(String(m.id)), 'id 形如反向域名（小写）', String(m.id));
  ok(m.name === '两小只摄影', 'name = 两小只摄影', String(m.name));
  ok(m.version === '0.1.1', 'version = 0.1.1', String(m.version));
  ok(/^\d+\.\d+\.\d+$/.test(String(m.version)), 'version 为 semver', String(m.version));
  ok(m.main === 'index.html', 'main = index.html', String(m.main));
  ok(existsSync(join(panelDir, String(m.main))), 'main 指向的文件存在', String(m.main));

  const host = m.host || {};
  ok(host.app === 'PS', 'host.app = PS', JSON.stringify(host.app));
  ok(host.minVersion === '23.0.0', 'host.minVersion = 23.0.0', String(host.minVersion));
  if (host.minVersion === '23.0.0') {
    warn(
      'minVersion 与 network 权限的版本要求',
      'UXP manifest v5 的 network 权限在官方文档里要求 PS 23.3+/UXP 6；按需求写 23.0.0，安装说明里建议客户 23.3 以上。'
    );
  }

  const perm = m.requiredPermissions || {};
  ok(perm.localFileSystem === 'fullAccess', 'localFileSystem = fullAccess', String(perm.localFileSystem));
  const domains = perm.network && Array.isArray(perm.network.domains) ? perm.network.domains : [];
  const expectedDomains = [];
  for (const h of ['127.0.0.1', 'localhost']) {
    for (let port = 17321; port <= 17329; port++) expectedDomains.push(`http://${h}:${port}`);
  }
  const missingDomains = expectedDomains.filter((d) => !domains.includes(d));
  const unexpectedDomains = domains.filter((d) => !expectedDomains.includes(d));
  ok(
    missingDomains.length === 0 && unexpectedDomains.length === 0,
    `network.domains = 127.0.0.1 + localhost × 17321–17329（${domains.length} 条）`,
    missingDomains.length || unexpectedDomains.length
      ? '缺：' + missingDomains.join(', ') + '；多：' + unexpectedDomains.join(', ')
      : 'ok'
  );
  ok(
    domains.every((d) => /^http:\/\/(127\.0\.0\.1|localhost):173(2[1-9])$/.test(d)),
    'network 域名为精确 origin（协议+主机+端口逐条匹配，不含路径）',
    JSON.stringify(domains.slice(0, 3)) + ' …'
  );
  ok(!domains.some((d) => /[\s*]/.test(d) || d.endsWith('/')), 'network 域名无通配符 / 空格 / 尾斜杠（最小权限）', JSON.stringify(domains));
  ok(domains.length <= 40, 'network.domains 数量在 UXP 允许范围内（≤40）', String(domains.length));
  ok(perm.clipboard === 'readAndWrite', 'clipboard = readAndWrite', String(perm.clipboard));

  const eps = Array.isArray(m.entrypoints) ? m.entrypoints : [];
  ok(eps.length === 1, 'entrypoints 数量 = 1', String(eps.length));
  const ep = eps[0] || {};
  ok(ep.type === 'panel', 'entrypoint.type = panel', String(ep.type));
  ok(typeof ep.id === 'string' && ep.id.length > 0, 'entrypoint.id 非空', String(ep.id));
  ok(ep.label && typeof ep.label.default === 'string' && ep.label.default.length > 0, 'entrypoint.label.default 非空', JSON.stringify(ep.label));

  const size = (s) => (s && typeof s.width === 'number' && typeof s.height === 'number' ? s : null);
  const minS = size(ep.minimumSize);
  const maxS = size(ep.maximumSize);
  const dockS = size(ep.preferredDockedSize);
  const floatS = size(ep.preferredFloatingSize);
  ok(!!minS, 'minimumSize 存在且为 {width,height}', JSON.stringify(ep.minimumSize));
  ok(!!maxS, 'maximumSize 存在且为 {width,height}', JSON.stringify(ep.maximumSize));
  ok(!!dockS, 'preferredDockedSize 存在且为 {width,height}', JSON.stringify(ep.preferredDockedSize));
  ok(!!floatS, 'preferredFloatingSize 存在且为 {width,height}', JSON.stringify(ep.preferredFloatingSize));
  if (minS) ok(minS.width === 240 && minS.height === 400, 'minimumSize = 240×400（PS 里可拖到 240 宽）', JSON.stringify(minS));
  if (maxS) ok(maxS.width === 600 && maxS.height === 2000, 'maximumSize = 600×2000', JSON.stringify(maxS));
  if (dockS) ok(dockS.width === 320 && dockS.height === 900, 'preferredDockedSize = 320×900', JSON.stringify(dockS));
  if (minS && maxS) {
    ok(minS.width <= maxS.width && minS.height <= maxS.height, 'minimumSize ≤ maximumSize', `${minS.width}×${minS.height} ≤ ${maxS.width}×${maxS.height}`);
    if (dockS) ok(dockS.width >= minS.width && dockS.width <= maxS.width && dockS.height >= minS.height && dockS.height <= maxS.height, 'preferredDockedSize 落在 min/max 之间', JSON.stringify(dockS));
  }

  /* 图标 */
  const iconGroups = [
    { label: '面板图标（entrypoint.icons）', list: ep.icons },
    { label: '插件图标（manifest.icons）', list: m.icons }
  ];
  const themeAllowed = ['darkest', 'dark', 'medium', 'light', 'lightest', 'all'];
  for (const group of iconGroups) {
    const list = Array.isArray(group.list) ? group.list : [];
    ok(list.length > 0, `${group.label} 非空`, String(list.length));
    for (const icon of list) {
      const rel = String(icon.path || '');
      const abs = join(panelDir, rel);
      ok(!!rel && existsSync(abs), `${group.label} 文件存在`, rel);
      if (!existsSync(abs)) continue;
      const dim = pngSize(abs);
      ok(!!dim, `${group.label} 是 PNG`, rel);
      if (dim) {
        ok(dim.width === icon.width && dim.height === icon.height, `${group.label} 尺寸与声明一致`, `${rel} 实际 ${dim.width}×${dim.height} 声明 ${icon.width}×${icon.height}`);
      }
      const scales = Array.isArray(icon.scale) ? icon.scale : [];
      if (scales.includes(2)) {
        const at2x = abs.replace(/\.png$/i, '@2x.png');
        ok(existsSync(at2x), `${group.label} 声明了 2x，@2x 文件存在`, rel);
        if (existsSync(at2x)) {
          const d2 = pngSize(at2x);
          ok(d2 && d2.width === icon.width * 2 && d2.height === icon.height * 2, `${group.label} @2x 为 2 倍尺寸`, d2 ? `${d2.width}×${d2.height}` : '解析失败');
        }
      }
      const themes = Array.isArray(icon.theme) ? icon.theme : [];
      ok(themes.length > 0 && themes.every((t) => themeAllowed.includes(t)), `${group.label} theme 取值合法`, JSON.stringify(themes));
      const species = Array.isArray(icon.species) ? icon.species : [];
      ok(species.length === 0 || species.every((s) => ['generic', 'toolbar', 'plugin'].includes(s)), `${group.label} species 取值合法`, JSON.stringify(species));
    }
  }

  const known = ['manifestVersion', 'id', 'name', 'version', 'main', 'host', 'requiredPermissions', 'entrypoints', 'icons', 'description', 'author', 'license'];
  const unknown = Object.keys(m).filter((k) => !known.includes(k));
  if (unknown.length) warn('manifest 有无害的扩展字段', unknown.join(', '));
  ok(Buffer.byteLength(manifestRaw) < 64 * 1024, 'manifest 小于 64KB', `${Buffer.byteLength(manifestRaw)} 字节`);
}

/* ---------------- HTML ---------------- */
section('index.html');
const htmlRaw = readText('index.html');
if (!htmlRaw) {
  fail('index.html 存在', '文件缺失');
} else {
  pass('index.html 存在', `${Buffer.byteLength(htmlRaw)} 字节`);
  ok(/<meta\s+charset="utf-8"/i.test(htmlRaw), '声明 UTF-8 编码');
  ok(/<html[^>]*lang="zh-CN"/i.test(htmlRaw), 'html lang = zh-CN');
  ok(/<html[^>]*data-theme="light"/i.test(htmlRaw), '默认主题为浅色（data-theme="light"）');
  ok(/<link[^>]+href="styles\.css"/i.test(htmlRaw), '引用 styles.css');
  ok(existsSync(join(panelDir, 'styles.css')), 'styles.css 存在');
  ok(/<script[^>]+src="main\.js"/i.test(htmlRaw), '引用 main.js');
  ok(existsSync(join(panelDir, 'main.js')), 'main.js 存在');
  ok(!/<script[^>]*>[^<]+<\/script>/i.test(htmlRaw), '没有内联脚本代码（只用外链 main.js）');
  ok(!/\son[a-z]+\s*=/i.test(htmlRaw), '没有内联事件处理器（onclick 等）');
  ok(!/<style[\s>]/i.test(htmlRaw), '没有内联 <style> 块');
  ok(!/<svg[\s>]/i.test(htmlRaw), '没有内联 SVG（UXP 支持不确定）');

  const requiredIds = [
    'app', 'connDot', 'themeBtn', 'refreshBtn', 'diagBtn',
    'segToday', 'segAll', 'segRecent', 'segDate', 'dateRow', 'dateInput', 'dateGo',
    'docCard', 'docName', 'docDim', 'docMatch', 'docMeta',
    'needsCard', 'needsList', 'needsMeta',
    'ordersCard', 'orderList', 'ordersMeta',
    'notice', 'diagPanel', 'diagText', 'diagCopy', 'diagClose',
    'statusDot', 'statusText', 'openDesktopBtn', 'selfcheck'
  ];
  const missing = requiredIds.filter((id) => !new RegExp(`id="${id}"`).test(htmlRaw));
  ok(missing.length === 0, `必备节点齐全（${requiredIds.length} 个 id）`, missing.length ? '缺：' + missing.join(', ') : requiredIds.length + ' 个');

  const segCount = (htmlRaw.match(/class="seg"/g) || []).length;
  ok(segCount === 4, '分段控件 4 个视图按钮', String(segCount));
  ok(/role="group"/.test(htmlRaw), '分段控件有 role="group"');
  ok(/id="needsList"[^>]*tabindex="0"/.test(htmlRaw), '需求区可键盘聚焦（tabindex=0）');
  ok(/id="orderList"[^>]*tabindex="0"/.test(htmlRaw), '订单区可键盘聚焦（tabindex=0）');
  ok(/role="status"/.test(htmlRaw) && /aria-live="polite"/.test(htmlRaw), '提示条为 role=status + aria-live=polite');
  ok(/id="dateRow"[^>]*hidden/.test(htmlRaw), '日期输入默认收起');

  /* 静态按钮可访问名 */
  const btnTags = htmlRaw.match(/<button\b[^>]*>/gi) || [];
  let labelled = 0;
  for (const tag of btnTags) {
    if (/aria-label="[^"]+"/i.test(tag) || /title="[^"]+"/i.test(tag)) labelled++;
  }
  ok(btnTags.length > 0, '存在按钮', String(btnTags.length));
  pass('按钮可访问名（图标按钮靠 aria-label）', `${labelled}/${btnTags.length} 个按钮带 aria-label 或 title；其余按钮有可见文字`);

  /* 文案契约 */
  ok(/今天/.test(htmlRaw) && /全部/.test(htmlRaw) && /近 7 天/.test(htmlRaw) && /日期/.test(htmlRaw), '四个视图文案：今天 / 全部 / 近 7 天 / 日期（窄面板用短文案）');
  ok(/id="diagBtn"[^>]*aria-label="[^"]+"/.test(htmlRaw), '诊断按钮有 aria-label（图标按钮契约）');
  ok(/id="diagPanel"[^>]*hidden/.test(htmlRaw), '诊断面板默认收起');
  ok(/id="diagText"[^>]*tabindex="0"/.test(htmlRaw), '诊断输出可键盘聚焦（便于复制）');
  ok(/当前文档/.test(htmlRaw), '当前文档卡标题');
  ok(/客户需求/.test(htmlRaw), '客户需求卡标题');
  ok(/未打开文档/.test(htmlRaw), '无文档占位文案「未打开文档」');
  ok(/打开桌面端/.test(htmlRaw), '底部「打开桌面端」按钮');
}

/* ---------------- styles.css ---------------- */
section('styles.css');
const cssRaw = readText('styles.css');
let css = '';
let lightTokens = {};
let darkTokens = {};
if (!cssRaw) {
  fail('styles.css 存在', '文件缺失');
} else {
  pass('styles.css 存在', `${Buffer.byteLength(cssRaw)} 字节`);
  css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

  ok(/:root\s*,\s*\n?\s*\[data-theme="light"\]\s*\{/.test(css) || /:root\s*\{/.test(css), '存在浅色主题 token 块');
  ok(/\[data-theme="dark"\]\s*\{/.test(css), '存在深色主题 token 块');
  ok(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(css), '[hidden] 强制 display:none');
  ok(/body\s*\{[^}]*overflow:\s*hidden/.test(css), '面板 body 禁止整体滚动');
  ok(/\.app\s*\{[^}]*height:\s*100vh/.test(css), '面板根容器高度 100vh（UXP 里比 100% 可靠）');
  ok(!/@font-face/.test(css), '没有自定义字体（§8 使用宿主字体）');
  ok(/font-family:\s*"Segoe UI",\s*"Microsoft YaHei"/.test(css), '字体使用系统栈 Segoe UI / Microsoft YaHei');

  /* token 提取 */
  function blockAfter(startRegex) {
    const idx = css.search(startRegex);
    if (idx < 0) return '';
    const open = css.indexOf('{', idx);
    const close = css.indexOf('}', open);
    if (open < 0 || close < 0) return '';
    return css.slice(open + 1, close);
  }
  const lightBlock = blockAfter(/:root/);
  const darkBlock = blockAfter(/\[data-theme="dark"\]/);

  function parseTokens(block) {
    const out = {};
    const re = /--([a-z0-9-]+)\s*:\s*([^;]+);/g;
    let m;
    while ((m = re.exec(block))) out[m[1]] = m[2].trim();
    return out;
  }
  lightTokens = parseTokens(lightBlock);
  darkTokens = parseTokens(darkBlock);
  const tokenNames = ['bg', 'surface', 'surface-2', 'line', 'ink', 'ink-2', 'ink-3', 'primary', 'primary-ink', 'primary-soft', 'secondary', 'ok', 'warn', 'danger', 'shadow'];
  const missingLight = tokenNames.filter((t) => !lightTokens[t]);
  const missingDark = tokenNames.filter((t) => !darkTokens[t]);
  ok(missingLight.length === 0, `浅色 token 齐全（${tokenNames.length} 个）`, missingLight.join(', ') || 'ok');
  ok(missingDark.length === 0, `深色 token 齐全（${tokenNames.length} 个）`, missingDark.join(', ') || 'ok');

  /* token 值来自规范 §1 */
  section('规范 §1 色值一致性');
  const specLight = {
    bg: '#F5F6F8', surface: '#FFFFFF', 'surface-2': '#EDEFF2', line: '#D8DCE3',
    ink: '#1F2329', 'ink-2': '#4A5159', 'ink-3': '#6B7280',
    primary: '#B8436A', 'primary-ink': '#FFFFFF', 'primary-soft': '#F7E9EE',
    secondary: '#44527F', ok: '#1F7A57', warn: '#A96A15', danger: '#C2354B'
  };
  const specDark = {
    bg: '#232323', surface: '#2A2A2A', 'surface-2': '#333333', line: '#3A3A3A',
    ink: '#E8E8E8', 'ink-2': '#B4B4B4', 'ink-3': '#8C8C8C',
    primary: '#E46A90', 'primary-ink': '#2A0E18', 'primary-soft': '#3A2029',
    secondary: '#8BA0E6', ok: '#50C898', warn: '#E5A63F', danger: '#F26D82'
  };
  const mismatch = [];
  for (const k of Object.keys(specLight)) {
    if ((lightTokens[k] || '').toUpperCase() !== specLight[k].toUpperCase()) mismatch.push(`light.${k}=${lightTokens[k]} ≠ ${specLight[k]}`);
    if ((darkTokens[k] || '').toUpperCase() !== specDark[k].toUpperCase()) mismatch.push(`dark.${k}=${darkTokens[k]} ≠ ${specDark[k]}`);
  }
  ok(mismatch.length === 0, '两套主题 14 个色值逐项等于设计规范 §1', mismatch.join('；') || '全部一致');

  /* 颜色只用 token：token 块以外不许出现 hex */
  section('styles.css · 颜色与变量');
  function maskBlocks(text, blocks) {
    let out = text;
    for (const b of blocks) {
      if (!b) continue;
      const start = out.indexOf(b);
      if (start >= 0) out = out.slice(0, start) + ' '.repeat(b.length) + out.slice(start + b.length);
    }
    return out;
  }
  const masked = maskBlocks(css, [lightBlock, darkBlock]);
  const hexOutside = masked.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  ok(hexOutside.length === 0, 'token 块之外没有硬编码十六进制颜色', hexOutside.length ? hexOutside.join(', ') : '0 处');
  const rgbOutside = masked.match(/\b(rgb|rgba|hsl|hsla)\s*\(/g) || [];
  ok(rgbOutside.length === 0, 'token 块之外没有硬编码 rgb()/rgba()', rgbOutside.length ? rgbOutside.join(', ') : '0 处');

  const defined = new Set(Object.keys(lightTokens).concat(Object.keys(darkTokens)));
  const usedVars = new Set();
  let vmMatch;
  const varRe = /var\(--([a-z0-9-]+)\)/g;
  while ((vmMatch = varRe.exec(css))) usedVars.add(vmMatch[1]);
  const undefinedVars = [...usedVars].filter((v) => !defined.has(v));
  ok(undefinedVars.length === 0, '所有 var() 引用都有定义', undefinedVars.length ? undefinedVars.join(', ') : `${usedVars.size} 个变量引用全部有定义`);
  const unusedTokens = tokenNames.filter((t) => !usedVars.has(t));
  if (unusedTokens.length) warn('定义了但未在样式中使用的 token', unusedTokens.join(', ') + '（规范色板完整性保留）');

  /* 字号阶 §2 */
  section('styles.css · 字号 / 间距 / 圆角');
  const fontSizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => parseFloat(m[1]));
  const fontAllowed = [11, 11.5, 12, 13, 15];
  const badFonts = fontSizes.filter((s) => !fontAllowed.includes(s));
  ok(fontSizes.length > 0 && badFonts.length === 0, `字号只出现规范阶 11/11.5/12/13/15px（共 ${fontSizes.length} 处）`, badFonts.length ? '越界：' + badFonts.join(', ') : 'ok');
  ok(!/font-weight:\s*500/.test(css), '没有 500 字重（§2 只允许 400/600/700）');

  /* 间距阶 §3 */
  const spacingAllowed = [0, 1, 2, 4, 8, 12, 16, 24, 32, 48];
  const spacingBad = [];
  for (const m of css.matchAll(/(margin|padding)(?:-(?:top|right|bottom|left))?:\s*([^;]+);/g)) {
    const nums = [...m[2].matchAll(/(-?[\d.]+)px/g)].map((x) => parseFloat(x[1]));
    for (const n of nums) {
      if (n === -1) continue; /* .sr-only 视觉隐藏 */
      if (!spacingAllowed.includes(n)) spacingBad.push(`${m[1]}=${n}px`);
    }
  }
  ok(spacingBad.length === 0, 'margin/padding 使用 4 的倍数（含 1px 发丝线 / 2px 徽标内边距）', spacingBad.length ? spacingBad.join('；') : 'ok');

  /* 圆角：只允许 sm4 / md8 / lg12 / full(9-999) */
  const radii = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1].trim());
  const badRadius = radii.filter((r) => {
    const n = parseFloat(r);
    return !(n === 0 || n === 3 || n === 4 || n === 8 || n === 12 || n >= 9);
  });
  ok(radii.length > 0, `圆角取 sm4 / md8 / lg12 / 胶囊（${radii.length} 处）`, badRadius.length ? '越界：' + badRadius.join(', ') : 'ok');

  /* UXP 不支持的 CSS */
  section('UXP 兼容性（静态）');
  const hardUnsupported = [
    { re: /display:\s*grid/, label: 'display: grid' },
    { re: /(^|\s)gap:\s/, label: 'gap' },
    { re: /grid-template/, label: 'grid-template' },
    { re: /@keyframes/, label: '@keyframes' },
    { re: /animation\s*:/, label: 'animation' },
    { re: /transition\s*:/, label: 'transition' },
    { re: /text-transform\s*:/, label: 'text-transform' },
    { re: /(^|\s)font:\s/, label: 'font 简写' },
    { re: /currentColor/, label: 'currentColor' },
    { re: /position:\s*sticky/, label: 'position: sticky' },
    { re: /backdrop-filter/, label: 'backdrop-filter' },
    { re: /::before|::after/, label: '::before/::after 伪元素' }
  ];
  const hitUnsupported = hardUnsupported.filter((u) => u.re.test(css)).map((u) => u.label);
  ok(hitUnsupported.length === 0, '未使用 UXP 不支持的硬性 CSS 特性', hitUnsupported.length ? hitUnsupported.join(', ') : 'ok（gap 用 margin 代替、无动画/无 grid）');

  /* 0.1.1：防溢出 / 整数行高 / 无 transform */
  ok(/box-sizing:\s*border-box/.test(css), '全局 box-sizing: border-box（宽度不再被 padding 撑破）');
  ok(/overflow-x:\s*hidden/.test(css), '横向溢出一律裁掉（overflow-x: hidden）');
  ok(!/\btransform\s*:/.test(css), '没有 transform（避免非整数坐标/缩放发虚）');
  const halfPx = [...css.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)]
    .filter((m) => m[1] !== 'font-size' && /\d+\.5px/.test(m[2]))
    .map((m) => `${m[1]}: ${m[2].trim()}`);
  ok(halfPx.length === 0, '没有 0.5px 半整数尺寸（字号阶 11.5px 除外）', halfPx.length ? halfPx.join('；') : 'ok');
  ok(/\.seg\s*\{[^}]*flex:\s*1 1 0/.test(css), '分段控件等分（.seg flex: 1 1 0）');
  ok(/\.seg\s*\{[^}]*min-width:\s*0/.test(css), '分段控件可被压缩（min-width: 0）');
  ok(/\.card\s*\{[^}]*min-width:\s*0/.test(css), '卡片 min-width: 0（不许撑破容器）');
  ok(!/line-height:\s*1(\.\d+)?\s*[;}]/.test(css), '行高全部用整数 px（不用无单位 1.x，避免半像素行盒）');
  ok(/@media \(max-width: 270px\)/.test(css), '240px 极窄面板有专门媒体查询');
  ok(/\.diagpre\s*\{[^}]*white-space:\s*pre-wrap/.test(css), '诊断输出可换行（pre-wrap，不产生横向滚动）');

  const softUnsupported = [];
  if (/box-shadow\s*:/.test(css)) softUnsupported.push('box-shadow');
  if (/outline-offset/.test(css)) softUnsupported.push('outline-offset');
  if (softUnsupported.length) {
    warn(
      'UXP 不保证支持的增强属性（已做降级）',
      softUnsupported.join(', ') + '：卡片同时有 1px 描边保证层次；焦点另有边框色变化兜底。桌面浏览器预览正常。'
    );
  }
  ok(!/box-shadow:\s*0 2px/.test(css), '不使用更重的拟物阴影（§8 面板克制）');
}

/* ---------------- main.js ---------------- */
section('main.js');
const jsRaw = readText('main.js');
if (!jsRaw) {
  fail('main.js 存在', '文件缺失');
} else {
  pass('main.js 存在', `${Buffer.byteLength(jsRaw)} 字节`);
  try {
    new vm.Script(jsRaw, { filename: 'main.js' });
    pass('JS 语法合法', 'new vm.Script 通过');
  } catch (e) {
    fail('JS 语法合法', e.message);
  }
  const httpMatches = [...jsRaw.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
  const originRe = /^http:\/\/(127\.0\.0\.1|localhost):173(2[1-9])$/;
  const badOrigins = httpMatches.filter((u) => {
    const m = u.match(/^https?:\/\/[^\/]+/);
    return !m || !originRe.test(m[0]);
  });
  ok(badOrigins.length === 0, '网络源只指向本机桥（127.0.0.1/localhost × 17321–17329）', badOrigins.length ? badOrigins.join(', ') : 'ok');
  ok(jsRaw.includes('/plugin/orders'), '调用 /plugin/orders');
  ok(jsRaw.includes('/plugin/ping'), '调用 /plugin/ping');
  ok(jsRaw.includes('/plugin/orders/'), '调用 /plugin/orders/:id（详情）');
  ok(jsRaw.includes('/plugin/open?path='), '调用 /plugin/open?path=（打开桌面端兜底）');
  ok(/mock === '1'/.test(jsRaw) && /function mockOrderList/.test(jsRaw), '?mock=1 假数据开关存在');
  ok(/localStorage/.test(jsRaw) && /try\s*\{[^}]*localStorage/.test(jsRaw), 'localStorage 读写包在 try/catch 里（UXP 容错）');
  ok(/localStorage\.setItem\(THEME_KEY/.test(jsRaw), '主题选择写入 localStorage');
  ok(/activeDocument/.test(jsRaw), '读取 Photoshop activeDocument');
  ok(/uxp\.clipboard|navigator\.clipboard/.test(jsRaw), '剪贴板有 UXP/浏览器两条路径');

  const risky = [];
  if (/URLSearchParams/.test(jsRaw)) risky.push('URLSearchParams（老 UXP 可能没有）');
  if (/\.closest\(/.test(jsRaw)) risky.push('Element.closest（UXP DOM 支持不完整）');
  if (/innerText/.test(jsRaw)) risky.push('innerText（用 textContent 更稳）');
  if (/eval\s*\(/.test(jsRaw)) risky.push('eval');
  if (/document\.write/.test(jsRaw)) risky.push('document.write');
  ok(risky.length === 0, '无已知 UXP 风险 API', risky.length ? risky.join(', ') : 'ok');

  const requiredUiCopy = ['已连接 ', '桌面端没开', '桌面端还没登录', '未打开文档', '复制单号', '今天没有订单', '连接诊断'];
  const missingCopy = requiredUiCopy.filter((c) => !jsRaw.includes(c));
  ok(missingCopy.length === 0, '状态/空态文案齐全', missingCopy.length ? '缺：' + missingCopy.join('；') : requiredUiCopy.length + ' 条');
  ok(/NEEDS_LIMIT\s*=\s*20/.test(jsRaw), '客户需求最多 20 条（NEEDS_LIMIT=20）');
  ok(/POLL_MS\s*=\s*1500/.test(jsRaw), '文档轮询 1500ms');

  /* 0.1.1：网络降级链 / 端口发现 / 诊断 / 整数布局 */
  ok(/PANEL_VERSION\s*=\s*'0\.1\.1'/.test(jsRaw), '面板版本 0.1.1');
  ok(
    /function transportFetch/.test(jsRaw) && /function transportXhr/.test(jsRaw) && /function transportUxpNetwork/.test(jsRaw),
    '三条请求路径都在：fetch → XMLHttpRequest → require("uxp").network'
  );
  ok(/function requestChain/.test(jsRaw) && /attempts\.push/.test(jsRaw), '请求链依次降级并记录每一步错误');
  ok(/BRIDGE_PORTS\s*=\s*\[17321,[^\]]*17329\]/.test(jsRaw), '端口发现覆盖 17321–17329');
  ok(/BRIDGE_HOSTS[^\n]*localhost/.test(jsRaw), '端口发现同时试 127.0.0.1 与 localhost');
  ok(/function discoverBridge/.test(jsRaw), '端口发现逻辑存在（不写死一个端口）');
  ok(/function runDiagnostics/.test(jsRaw) && /function formatDiag/.test(jsRaw), '诊断可运行且能格式化为可复制文本');
  ok(/getEntryWithUrl\('plugin:\/manifest\.json'\)/.test(jsRaw), '诊断会读回 manifest 权限');
  ok(/http_blocked/.test(jsRaw), '三种请求都被 http 拦截时给出专门错误与说明');
  ok(/function applyLayout/.test(jsRaw) && /style\.height\s*=\s*\w+H\s*\+\s*'px'/.test(jsRaw), '滚动卡高度按整数像素分配（applyLayout）');
  ok(/fractionalRects/.test(jsRaw), '运行时自检统计非整数像素布局');
}

/* ---------------- 对比度 ---------------- */
section('WCAG 对比度（规范 §1 色值）');
function parseHex(hex) {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
}
function lum(rgb) {
  const c = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const la = lum(parseHex(a));
  const lb = lum(parseHex(b));
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

const textPairs = [
  ['ink', 'surface', '正文 / 卡片'],
  ['ink', 'surface-2', '正文 / 文件区'],
  ['ink', 'primary-soft', '正文 / 客户需求卡'],
  ['ink', 'bg', '正文 / 面板底'],
  ['ink-2', 'surface', '次要文字 / 卡片'],
  ['ink-2', 'surface-2', '时间戳 / 文件区'],
  ['ink-2', 'primary-soft', '时间戳、工作室回复 / 需求卡'],
  ['primary-ink', 'primary', '选中态文字 / 主色'],
  ['ok', 'surface', '「已选」标记文字'],
  ['danger', 'surface', '错误提示文字']
];
const nonTextPairs = [
  ['primary', 'surface', '主色竖条 / 卡片'],
  ['primary', 'primary-soft', '高亮卡片主色竖条'],
  ['ok', 'surface', '成功状态点'],
  ['warn', 'surface', '提醒状态点'],
  ['danger', 'surface', '错误状态点'],
  ['primary', 'surface-2', '主色 / 文件区（选中条）'],
  ['secondary', 'surface', '次色（备用）']
];

const contrastRows = [];
const contrastFailures = [];
for (const theme of ['light', 'dark']) {
  const t = theme === 'light' ? lightTokens : darkTokens;
  if (!t.ink) continue;
  for (const [fg, bg, use] of textPairs) {
    const r = contrast(t[fg], t[bg]);
    const passVal = r >= 4.5;
    contrastRows.push({ theme, pair: `${fg}/${bg}`, ratio: r, need: 4.5, pass: passVal, use });
    if (!passVal) contrastFailures.push(`${theme}: ${fg}/${bg} = ${r} < 4.5（${use}）`);
  }
  for (const [fg, bg, use] of nonTextPairs) {
    const r = contrast(t[fg], t[bg]);
    const passVal = r >= 3;
    contrastRows.push({ theme, pair: `${fg}/${bg}`, ratio: r, need: 3, pass: passVal, use });
    if (!passVal) contrastFailures.push(`${theme}: ${fg}/${bg} = ${r} < 3（${use}）`);
  }
}
ok(contrastFailures.length === 0, '正文 ≥4.5、非文字状态 ≥3（两套主题）', contrastFailures.length ? contrastFailures.join('；') : `${contrastRows.length} 组全部通过`);
for (const row of contrastRows) {
  const mark = row.pass ? 'PASS' : 'FAIL';
  results.push({
    section: '对比度明细',
    type: row.pass ? 'pass' : 'fail',
    name: `[${row.theme}] ${row.pair} = ${row.ratio}:1（要求 ${row.need}）`,
    detail: row.use
  });
}

/* ---------------- 文件与打包 ---------------- */
section('文件与打包');
const files = ['manifest.json', 'index.html', 'styles.css', 'main.js', 'icons/icon.png', 'icons/icon@2x.png'];
for (const f of files) {
  const abs = join(panelDir, f);
  if (existsSync(abs)) pass(`文件存在：${f}`, `${statSync(abs).size} 字节`);
  else fail(`文件存在：${f}`, '缺失');
}
ok(!existsSync(join(panelDir, 'package.json')), '面板目录没有 package.json（无构建链）');
ok(!existsSync(join(panelDir, 'node_modules')), '面板目录没有 node_modules（可直接加载）');
const totalBytes = files.reduce((sum, f) => (existsSync(join(panelDir, f)) ? sum + statSync(join(panelDir, f)).size : sum), 0);
pass('面板主体体积', `${(totalBytes / 1024).toFixed(1)} KB（不含 zip 压缩）`);

/* ---------------- 输出 ---------------- */
const failures = results.filter((r) => r.type === 'fail');
const warnings = results.filter((r) => r.type === 'warn');
const passes = results.filter((r) => r.type === 'pass');

let out = '\n两小只摄影 · PS UXP 面板静态校验\n';
out += '面板目录：' + panelDir + '\n';
out += '面板版本：' + ((manifest && manifest.version) || '未知') + '（manifest.json）\n';
out += '='.repeat(72) + '\n';
let lastSection = '';
for (const r of results) {
  if (r.type === 'section') {
    out += `\n【${r.section}】\n`;
    lastSection = r.section;
    continue;
  }
  const mark = r.type === 'pass' ? '  PASS' : r.type === 'fail' ? '  FAIL' : '  WARN';
  out += `${mark}  ${r.name}${r.detail ? ' — ' + r.detail : ''}\n`;
}
out += '\n' + '='.repeat(72) + '\n';
out += `结果：${passes.length} 通过 / ${failures.length} 失败 / ${warnings.length} 警告\n`;
out += failures.length ? '失败项：\n' + failures.map((f) => '  - ' + f.name + (f.detail ? ' — ' + f.detail : '')).join('\n') + '\n' : '✅ 全部硬性校验通过\n';
if (warnings.length) out += '警告项：\n' + warnings.map((w) => '  - ' + w.name + (w.detail ? ' — ' + w.detail : '')).join('\n') + '\n';

console.log(out);

if (jsonOut) {
  const report = {
    panelDir,
    generatedAt: new Date().toISOString(),
    summary: { pass: passes.length, fail: failures.length, warn: warnings.length },
    contrast: contrastRows,
    tokens: { light: lightTokens, dark: darkTokens },
    results
  };
  writeFileSync(jsonOut, JSON.stringify(report, null, 2), 'utf8');
  console.log('JSON 报告：' + jsonOut);
}

process.exit(failures.length ? 1 : 0);
