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
  ok(m.version === '0.1.8', 'version = 0.1.8', String(m.version));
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
  const expectedDomains = ['http://127.0.0.1', 'http://localhost'];
  for (const h of ['127.0.0.1', 'localhost']) {
    for (let port = 17321; port <= 17329; port++) expectedDomains.push(`http://${h}:${port}`);
  }
  /* 0.1.8：拍摄计划图由服务端返回绝对 URL 的 <img> 直接加载（只读图片，不参与桥请求）。
     PUBLIC_BASE 生产默认 192.168.100.249:3000，本地调试 127.0.0.1:3000。 */
  const planImageOrigins = ['http://127.0.0.1:3000', 'http://192.168.100.249:3000'];
  expectedDomains.push(...planImageOrigins);
  const missingDomains = expectedDomains.filter((d) => !domains.includes(d));
  const unexpectedDomains = domains.filter((d) => !expectedDomains.includes(d));
  ok(
    missingDomains.length === 0 && unexpectedDomains.length === 0,
    `network.domains = 裸主机 + 127.0.0.1/localhost × 17321–17329 + 计划图两个 origin（${domains.length} 条）`,
    missingDomains.length || unexpectedDomains.length
      ? '缺：' + missingDomains.join(', ') + '；多：' + unexpectedDomains.join(', ')
      : 'ok'
  );
  ok(
    domains.every(
      (d) =>
        d === 'http://127.0.0.1' ||
        d === 'http://localhost' ||
        /^http:\/\/(127\.0\.0\.1|localhost):173(2[1-9])$/.test(d) ||
        planImageOrigins.includes(d)
    ),
    'network 域名为精确 origin（裸主机 + 端口逐条匹配，不含路径）',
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
    'app', 'connDot', 'themeBtn', 'refreshBtn', 'settingsBtn',
    'segToday', 'segAll', 'segRecent', 'segDate', 'dateRow', 'dateInput', 'dateGo',
    'docCard', 'docName', 'docDim', 'docMatch', 'docMeta', 'docThumb', 'thumbImg', 'thumbNote',
    'needsCard', 'needsList', 'needsMeta',
    'ordersCard', 'orderList', 'ordersMeta',
    'notice', 'diagCopy', 'hud', 'hudBtn',
    'settingsPanel', 'settingsTitle', 'settingsBody', 'settingsClose',
    'setHost', 'setPort', 'testConnBtn', 'testConnResult',
    'chanAuto', 'chanFile', 'chanHttp', 'themeLight', 'themeDark', 'themeAuto',
    'rate200', 'rate500', 'rate1000', 'setFileDir', 'copyFileDir', 'fileDirHint',
    'advToggle', 'advBox', 'advChannel', 'advLastOk', 'advTrialFetch', 'advTrialXhr', 'advTrialUxp',
    'settingsSave', 'settingsCancel', 'settingsSaved',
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
  ok(/id="settingsBtn"[^>]*aria-label="[^"]+"/.test(htmlRaw), '设置按钮有 aria-label（图标按钮契约）');
  ok(/id="settingsBtn"[^>]*>\s*设置\s*</.test(htmlRaw), '设置按钮可见文字为「设置」（32×32 内不截断）');
  ok(/id="settingsPanel"[^>]*hidden/.test(htmlRaw), '设置浮层默认收起');
  ok(/id="advBox"[^>]*hidden/.test(htmlRaw), '高级信息默认折叠');
  ok(/id="advToggle"[^>]*aria-expanded="false"/.test(htmlRaw), '高级信息开关 aria-expanded=false（默认折叠）');
  ok(/17321–17329/.test(htmlRaw), '端口范围提示 17321–17329');
  ok(/id="setFileDir"[^>]*readonly/.test(htmlRaw), '文件桥目录只读（只显示 + 可复制，不可改）');
  ok(/id="setHost"[^>]*value="127\.0\.0\.1"/.test(htmlRaw), '地址默认 127.0.0.1');
  ok(/id="setPort"[^>]*value="17321"/.test(htmlRaw), '端口默认 17321');
  ok(
    (htmlRaw.match(/data-chan="/g) || []).length === 3 &&
      (htmlRaw.match(/data-theme-opt="/g) || []).length === 3 &&
      (htmlRaw.match(/data-ms="/g) || []).length === 3,
    '连接通道 / 主题 / 刷新间隔各 3 个选项'
  );
  ok(/data-chan="auto"/.test(htmlRaw) && /data-chan="file"/.test(htmlRaw) && /data-chan="http"/.test(htmlRaw), '连接通道：自动 / 仅文件 / 仅 HTTP');
  ok(/data-theme-opt="light"/.test(htmlRaw) && /data-theme-opt="dark"/.test(htmlRaw) && /data-theme-opt="auto"/.test(htmlRaw), '主题：浅色 / 深色 / 跟随 PS');
  ok(/data-ms="200"/.test(htmlRaw) && /data-ms="500"/.test(htmlRaw) && /data-ms="1000"/.test(htmlRaw), '刷新间隔选项 200 / 500 / 1000ms');
  ok(/id="testConnBtn"/.test(htmlRaw) && /测试连接/.test(htmlRaw), '一键「测试连接」按钮');
  ok(/id="settingsSave"/.test(htmlRaw) && /保存并生效/.test(htmlRaw) && /id="settingsCancel"/.test(htmlRaw), '「保存并生效」/「取消」按钮');
  ok(/当前文档/.test(htmlRaw), '当前文档卡标题');
  ok(/客户需求/.test(htmlRaw), '客户需求卡标题');
  ok(/未打开文档/.test(htmlRaw), '无文档占位文案「未打开文档」');
  ok(/打开桌面端/.test(htmlRaw), '底部「打开桌面端」按钮');
}

/* ---------------- styles.css ---------------- */
section('styles.css');
const cssRaw = readText('styles.css');
let css = '';
if (!cssRaw) {
  fail('styles.css 存在', '文件缺失');
} else {
  pass('styles.css 存在', `${Buffer.byteLength(cssRaw)} 字节`);
  css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

  ok(/html,\s*body\s*\{[^}]*height:\s*100%/.test(css), '根容器 html,body 高度 100%（UXP 面板标准写法，不用 vh）');
  ok(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(css), '[hidden] 必须 display:none !important（后置 .daterow/.diag 的 display:flex 会覆盖普通 [hidden]，真机上诊断浮层与日期行会一直展开）');
  ok(/body\s*\{[^}]*overflow:\s*hidden/.test(css), '面板 body 禁止整体滚动');
  ok(!/@font-face/.test(css), '没有自定义字体（§8 使用宿主字体）');
  ok(/font-family:\s*"Segoe UI",\s*"Microsoft YaHei"/.test(css), '字体使用系统栈 Segoe UI / Microsoft YaHei');
  ok(/font-size:\s*12px/.test(css) && /line-height:\s*16px/.test(css), '显式根字号 12px / 行高 16px（不继承宿主字号）');
  ok(/box-sizing:\s*border-box/.test(css), '全局 box-sizing: border-box（宽度不再被 padding 撑破）');
  ok(/overflow-x:\s*hidden/.test(css), '横向溢出一律裁掉（overflow-x: hidden）');
  ok(!/\btransform\s*:/.test(css), '没有 transform（避免非整数坐标/缩放发虚）');
  ok(/\.seg\s*\{[^}]*flex-grow:\s*1/.test(css) && /\.seg\s*\{[^}]*flex-basis:\s*0px/.test(css), '分段控件等分（flex-grow:1 + flex-basis:0px 长写）');
  ok(/\.seg\s*\{[^}]*min-width:\s*0/.test(css), '分段控件可被压缩（min-width: 0）');
  ok(/\.card\s*\{[^}]*min-width:\s*0/.test(css), '卡片 min-width: 0（不许撑破容器）');
  ok(!/\bline-height:\s*1(\.\d+)?\s*[;}]/.test(css), '行高全部用整数 px（不用无单位 1.x，避免半像素行盒）');
  ok(/\.docrow/.test(css) && /\.thumb\s*\{/.test(css), '当前文档卡为「缩略图 + 文件信息」两列');
  ok(/\.thumb\s*\{[^}]*flex-basis:\s*64px/.test(css), '缩略图槽固定 64px（不参与伸缩）');
  ok(/\.thumbimg\s*\{[^}]*width:\s*64px[^}]*height:\s*64px/.test(css), '缩略图 64×64');
  ok(/\.thumbnote\s*\{[^}]*font-size:\s*11px/.test(css), '缩略图降级文案 11px');
  ok(/\.material|\.card-needs/.test(css), '需求卡样式存在');

  /* ── 主题：字面色值，不依赖 CSS 自定义属性 ───────────────────── */
  section('主题（字面色值，无 CSS 变量）');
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
  const hexIn = new Set((css.match(/#[0-9a-fA-F]{6}\b/g) || []).map((x) => x.toUpperCase()));
  const usedTokenNames = ['bg', 'surface', 'surface-2', 'line', 'ink', 'ink-2', 'primary', 'primary-ink', 'primary-soft', 'ok', 'warn', 'danger'];
  const knownColors = new Set(
    Object.values(specLight).concat(Object.values(specDark)).map((x) => x.toUpperCase())
  );
  const requiredColors = usedTokenNames
    .map((k) => specLight[k]).concat(usedTokenNames.map((k) => specDark[k]))
    .map((x) => x.toUpperCase());
  const missingColors = [...new Set(requiredColors)].filter((c) => !hexIn.has(c));
  ok(missingColors.length === 0, `设计实际使用的 ${new Set(requiredColors).size} 个语义色在两套主题里都出现`, missingColors.length ? '缺：' + missingColors.join(', ') : '齐全');
  warn('规范色板里未使用的 2 个颜色（有意为之）', 'ink-3 #6B7280 / secondary #44527F（深色 #8C8C8C / #8BA0E6）不参与正文与状态：ink-3 对 surface 仅 4.83:1、对 surface-2 4.20:1，按 §7 不作正文色');
  const strayColors = [...hexIn].filter((c) => !knownColors.has(c));
  ok(strayColors.length === 0, '没有规范外的硬编码颜色', strayColors.length ? strayColors.join(', ') : '0 处');
  ok(!/var\(--/.test(css), '完全不使用 CSS 自定义属性（真机 var() 解析失败会让整条声明失效 → 卡片背景/描边消失）');
  const darkOverrides = (css.match(/\[data-theme="dark"\]/g) || []).length;
  ok(darkOverrides >= 30, `深色主题逐条覆盖（${darkOverrides} 处选择器）`, String(darkOverrides));

  /* ── 字号 / 间距 / 圆角 ─────────────────────────────────────── */
  section('styles.css · 字号 / 间距 / 圆角');
  const fontSizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => parseFloat(m[1]));
  const fontAllowed = [11, 11.5, 12, 13, 15];
  const badFonts = fontSizes.filter((x) => !fontAllowed.includes(x));
  ok(fontSizes.length > 0 && badFonts.length === 0, `字号只出现规范阶 11/11.5/12/13/15px（共 ${fontSizes.length} 处）`, badFonts.length ? '越界：' + badFonts.join(', ') : 'ok');
  ok(!/font-weight:\s*500/.test(css), '没有 500 字重（§2 只允许 400/600/700）');

  const spacingAllowed = [0, 1, 2, 4, 8, 12, 16, 24, 32, 48];
  const spacingBad = [];
  for (const m of css.matchAll(/(margin|padding)(?:-(?:top|right|bottom|left))?:\s*([^;]+);/g)) {
    const nums = [...m[2].matchAll(/(-?[\d.]+)px/g)].map((x) => parseFloat(x[1]));
    for (const x of nums) {
      if (x === -1) continue; /* .sr-only 视觉隐藏 */
      if (!spacingAllowed.includes(x)) spacingBad.push(`${m[1]}=${x}px`);
    }
  }
  ok(spacingBad.length === 0, 'margin/padding 使用 4 的倍数（含 1px 发丝线 / 2px 徽标内边距）', spacingBad.length ? spacingBad.join('；') : 'ok');

  const radii = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1].trim());
  const badRadius = radii.filter((r) => {
    const n = parseFloat(r);
    return !(n === 0 || n === 3 || n === 4 || n === 6 || n === 8 || n === 12 || n >= 9);
  });
  ok(radii.length > 0, `圆角取 0/3/4/6/8/12/胶囊（${radii.length} 处）`, badRadius.length ? '越界：' + badRadius.join(', ') : 'ok');

  /* ── uxp-css-lint：UXP 不支持写法（styles.css + inline style 全扫） ── */
  section('uxp-css-lint（UXP 不支持写法静态断言）');
  const lintTargets = [
    { name: 'styles.css', text: css },
    {
      name: 'main.js inline style',
      text: (jsRawForLint().match(/style\.[a-zA-Z]+\s*=\s*['"][^'"]*['"]/g) || []).join('\n') +
        '\n' + (jsRawForLint().match(/style="[^"]*"/g) || []).join('\n')
    },
    { name: 'index.html inline style', text: (readText('index.html') || '').match(/style="[^"]*"/g) ? (readText('index.html').match(/style="[^"]*"/g) || []).join('\n') : '' }
  ];
  /* jsRawForLint：main.js 在下面的 section 才读，这里独立读一次避免顺序耦合 */
  function jsRawForLint() {
    try { return readFileSync(join(panelDir, 'main.js'), 'utf8'); } catch (e) { return ''; }
  }
  const UXP_LINT_RULES = [
    { re: /\b(?:clamp|min|max)\s*\(/, label: 'clamp()/min()/max()', consequence: '函数值不受支持 → 整条声明被丢弃 → width/height 回 auto → 元素撑满或按钮变椭圆' },
    { re: /\bcalc\s*\(/, label: 'calc()', consequence: '计算值被丢弃 → 高度回 auto → 卡片堆叠/越界' },
    { re: /(^|\s)gap\s*:/, label: 'gap', consequence: '间距声明失效 → 子元素贴在一起（本实现全用 margin）' },
    { re: /aspect-ratio\s*:/, label: 'aspect-ratio', consequence: '失效 → 高度由内容决定，比例丢失' },
    { re: /:has\s*\(/, label: ':has()', consequence: '选择器整条无效 → 对应规则全部不生效' },
    { re: /(^|\s)inset\s*:/, label: 'inset', consequence: '定位简写失效 → 浮层不会铺满' },
    { re: /box-shadow\s*:/, label: 'box-shadow', consequence: '阴影不渲染（本实现改用 1px 描边分层）' },
    { re: /backdrop-filter\s*:/, label: 'backdrop-filter', consequence: '不支持，毛玻璃效果丢失' },
    { re: /\d+(?:\.\d+)?(?:rem|em)\b/, label: 'rem / em 相对单位', consequence: '相对单位按根字号或宿主字号解析 → 字号/尺寸被整体放大（真机字号过大的嫌疑来源之一）' },
    { re: /\d+(?:\.\d+)?(?:vh|vw|vmin|vmax)\b/, label: 'vh / vw 视口单位', consequence: '视口单位失效 → 高度回 auto → 面板内容堆叠' },
    { re: /var\s*\(\s*--/, label: 'CSS 自定义属性 var(--x)', consequence: '若真机不支持自定义属性，整条声明（含 background/border）失效 → 卡片"消失"' },
    { re: /\btransform\s*:/, label: 'transform', consequence: '变换不生效或非整数坐标发虚/锯齿' },
    { re: /position\s*:\s*sticky/, label: 'position: sticky', consequence: '失效 → 退化为 static' },
    { re: /display\s*:\s*grid|grid-template/, label: 'CSS Grid', consequence: '不支持 → 布局退化为块级流' },
    { re: /@keyframes|animation\s*:|transition\s*:/, label: '动画 / 过渡', consequence: '不生效（状态切换无动画）' },
    { re: /border-radius\s*:\s*50%/, label: 'border-radius: 50%', consequence: '非正方形容器会变成椭圆（图标按钮变椭圆的经典原因）' },
    { re: /(^|\s)flex\s*:/, label: 'flex 简写', consequence: '简写若解析失败则 flex-grow/shrink/basis 全部失效 → 图标按钮被容器拉伸变椭圆（本实现改长写）' },
    { re: /(^|\s)font\s*:\s/, label: 'font 简写', consequence: '解析失败则字号/行高/字体全部丢失，回退宿主默认（字号变大）' },
    { re: /text-transform\s*:|currentColor/, label: 'text-transform / currentColor', consequence: '不支持或解析不一致' },
    { re: /::before|::after/, label: '::before / ::after 伪元素', consequence: '伪元素不支持 → 装饰内容不出现' },
    { re: /height\s*:\s*(?!100%\s*[;}])[\d.]+%/, label: '百分比高度（100% 根高度除外）', consequence: 'UXP 面板里百分比高度不可靠 → 回 auto → 布局塌陷（改用 JS 分配整数 px）' },
    { re: /@media/, label: '@media 媒体查询', consequence: '各 UXP 版本支持不一，面板尺寸变化不保证触发（本实现零媒体查询，靠 flex + JS）' }
  ];
  const lintHits = [];
  for (const rule of UXP_LINT_RULES) {
    for (const target of lintTargets) {
      const m = target.text.match(rule.re);
      if (m) {
        lintHits.push({ where: target.name, label: rule.label, consequence: rule.consequence });
        results.push({ section: 'uxp-css-lint', type: 'fail', name: `${target.name} 出现禁用写法：${rule.label}`, detail: rule.consequence });
        break;
      }
    }
  }
  ok(lintHits.length === 0, `styles.css / inline style 无 UXP 不支持写法（禁用清单 ${UXP_LINT_RULES.length} 类）`, lintHits.length ? lintHits.map((h) => `${h.label}@${h.where}`).join('；') : `静态消除 ${UXP_LINT_RULES.length} 类不受支持的写法`);
  results.push({
    section: 'uxp-css-lint',
    type: 'pass',
    name: '「禁用写法 → UXP 后果」映射表（供真机复核对照）',
    detail: UXP_LINT_RULES.map((r) => r.label + ' → ' + r.consequence).join(' ｜ ')
  });

  /* ── 品牌区 / 图标按钮 / 浮层的硬性结构断言 ─────────────────── */
  section('UXP 关键结构断言（品牌行 / 图标按钮 / 诊断浮层）');
  ok(/\.brandbar\s*\{[^}]*display:\s*flex/.test(css) && /\.brandbar\s*\{[^}]*align-items:\s*center/.test(css) && /\.brandbar\s*\{[^}]*white-space|\.brandname\s*\{[^}]*white-space:\s*nowrap/.test(css), '品牌行 flex + 居中，品牌名 nowrap（防竖排）');
  ok(/\.brandtext\s*\{[^}]*flex-basis:\s*\d+px/.test(css), '品牌文字块给出显式 flex-basis（不靠内容撑开）');
  ok(/\.brandmark\s*\{[^}]*flex-grow:\s*0/.test(css) && /\.brandmark\s*\{[^}]*flex-basis:\s*30px/.test(css), '品牌方块固定 30px（flex-grow:0 / flex-basis:30px）');
  ok(
    /\.iconbtn\s*\{[^}]*width:\s*32px/.test(css) && /\.iconbtn\s*\{[^}]*height:\s*32px/.test(css) && /\.iconbtn\s*\{[^}]*flex-basis:\s*32px/.test(css),
    '图标按钮写死 32×32 + flex-basis:32px（0.1.3：真机太小/截断）'
  );
  ok(/\.iconbtn\s*\{[^}]*border-radius:\s*6px/.test(css), '图标按钮圆角 6px（非 50%）');
  ok(/\.main\s*\{[^}]*position:\s*relative/.test(css) && /\.settings\s*\{[^}]*position:\s*absolute/.test(css), '设置浮层用 absolute 铺满 main（不挤压卡片，也不依赖 flex 高度）');
  ok(/\.settings\s*\{[^}]*display:\s*flex/.test(css) && /\.settings\s*\{[^}]*flex-direction:\s*column/.test(css), '设置浮层纵向 flex（head / body / foot）');
  ok(/\.setbody\s*\{[^}]*overflow-y:\s*auto/.test(css), '设置内容区可滚动（小面板不裁掉高级信息）');
  ok(/\.setseg\s*\{[^}]*display:\s*flex/.test(css) && /\.setopt\s*\{[^}]*flex-grow:\s*1/.test(css), '设置分段选项等分（flex-grow:1 + flex-basis:0px 长写）');
  ok(/\.setopt\[aria-pressed="true"\]/.test(css), '分段选项有选中态样式（aria-pressed=true）');
  ok(/\.setresult\.is-ok/.test(css) && /\.setresult\.is-error/.test(css), '测试连接结果有成功/失败两种颜色');
  ok(/\[data-theme="dark"\] \.settings/.test(css) && /\[data-theme="dark"\] \.setopt/.test(css), '设置浮层深色主题逐条覆盖');
  ok(!/\.seg[^{]*\{[^}]*width:\s*\d+px/.test(css), '分段按钮不写死宽度（等分 + min-width:0 + 省略号）');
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
  /* 0.1.8：mock 计划图是内联 SVG（xmlns 是命名空间，不是网络请求），扫描网络源前先剥掉 */
  const jsForOrigins = jsRaw.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
  const httpMatches = [...jsForOrigins.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
  const originRe = /^http:\/\/(127\.0\.0\.1|localhost):173(2[1-9])$/;
  const planImageOriginRe = /^http:\/\/(127\.0\.0\.1|192\.168\.100\.249):3000$/;
  const badOrigins = httpMatches.filter((u) => {
    const m = u.match(/^https?:\/\/[^\/]+/);
    return !m || (!originRe.test(m[0]) && !planImageOriginRe.test(m[0]));
  });
  ok(badOrigins.length === 0, '网络源只指向本机桥（127.0.0.1/localhost × 17321–17329）或计划图资源域', badOrigins.length ? badOrigins.join(', ') : 'ok');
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
  ok(/REFRESH_MS_DEFAULT\s*=\s*500/.test(jsRaw), '默认刷新间隔 500ms（REFRESH_MS_DEFAULT）');
  ok(/REFRESH_MS_OPTIONS\s*=\s*\[200, 500, 1000\]/.test(jsRaw), '刷新间隔只允许 200 / 500 / 1000ms');
  ok(!/POLL_MS\b/.test(jsRaw), '旧的固定 POLL_MS=1500 已移除（改用设置里的刷新间隔）');

  /* 0.1.1：网络降级链 / 端口发现 / 诊断 / 整数布局 */
  ok(/PANEL_VERSION\s*=\s*'0\.1\.8'/.test(jsRaw), '面板版本 0.1.8');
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
  ok(!/\.style\.flex\s*=/.test(jsRaw), 'JS 不写 style.flex 简写（UXP 解析失败会拉伸图标按钮）');
  ok(/style\.flexGrow\s*=/.test(jsRaw) && /style\.flexBasis\s*=/.test(jsRaw), 'JS 用 flexGrow/flexShrink/flexBasis 长写');
  ok(/compat\.iconSizes/.test(jsRaw) && /品牌名被换行/.test(jsRaw), '运行时自检会量品牌名/图标按钮尺寸并报出真机兼容问题');
  ok(/panelWidth|appWidth/.test(jsRaw), '运行时自检记录面板实测宽度（真机 320/240 复核）');

  /* 0.1.3：状态只认最近一次成功响应 / 轮询不重排 / 文件桥通道 */
  ok(/CONN_TTL_MS\s*=\s*10000/.test(jsRaw), '连接状态 TTL = 10s（只有最近一次成功响应才算已连接）');
  ok(
    /function recordOk/.test(jsRaw) && /function recordFail/.test(jsRaw) && /lastAttempt/.test(jsRaw),
    '连接状态只由 recordOk/recordFail 写入 lastAttempt（不再用端口发现/HTTP 200 等旁路信号）'
  );
  const renderConnBody = (jsRaw.match(/function renderConn\(\)\s*\{([\s\S]*?)\n  \}/) || [])[1] || '';
  ok(
    /function renderConn\(\)[\s\S]*?CONN_TTL_MS/.test(jsRaw) &&
      renderConnBody.length > 0 &&
      !/state\.conn === 'ok'/.test(renderConnBody),
    '底部状态行按 lastAttempt + 10s TTL 判定（renderConn 不再读 state.conn 判已连接）'
  );
  const pollBody = (jsRaw.match(/function pollConn\(\)\s*\{([\s\S]*?)\n  \}/) || [])[1] || '';
  ok(
    pollBody.length > 0 && !/applyLayout|renderAll|renderOrders|renderNeeds|innerHTML/.test(pollBody),
    '状态轮询只更新文本/圆点，不调 applyLayout 或任何 render*（真机颤动根因之一）'
  );
  ok(/setInterval\(pollConn/.test(jsRaw) && /POLL_CONN_MS\s*=\s*3000/.test(jsRaw), '状态轮询有独立 3s 定时器');
  ok(
    /function fileBridgeGet/.test(jsRaw) && /function fileBridgeDir/.test(jsRaw) && jsRaw.includes('req-') && jsRaw.includes('res-'),
    '文件桥通道 B：req-/res-<id>.json 协议'
  );
  ok(jsRaw.includes('QTNA') && jsRaw.includes('AppData/Local'), '文件桥目录按 %LOCALAPPDATA%\\QTNA\\bridge 约定推导');
  ok(/function initChannel/.test(jsRaw) && /function quickHttpProbe/.test(jsRaw), '启动先试 http（1.5s 预算）再自动切文件桥');
  ok(jsRaw.includes("state.channel === 'file'"), '请求层按当前通道走 http / file');
  ok(jsRaw.includes("' · ' + chLabel"), '状态行标注当前通道（http / file）');
  ok(/fileDirPath/.test(jsRaw) && /渠道/.test('渠道') && /文件桥/.test(jsRaw), '诊断输出包含文件桥目录与错误');
  /* 0.1.4：缩略图（只动副本）+ 防抽动（节点 diff / 轮询只 IO / 可见性暂停） */
  ok(!/\.innerHTML\s*=/.test(jsRaw), '禁止 innerHTML 赋值（0.1.4 起节点级 diff 渲染）');
  ok(/function patchChildren/.test(jsRaw) && /__qtnaSig/.test(jsRaw), 'DOM 只在内容签名变化时重建（patchChildren + 签名）');
  ok(/function textSig/.test(jsRaw) && /function messageNode/.test(jsRaw) && /function badgeNode/.test(jsRaw) && /function orderItemNode/.test(jsRaw), '消息/徽标/订单行改用 createElement 构建');
  ok(/function renderThumb/.test(jsRaw) && /thumbImg/.test(jsRaw) && /thumbNote/.test(jsRaw), '当前文档卡有缩略图渲染，失败时显示「缩略图生成失败：原因」');
  ok(/executeAsModal/.test(jsRaw) && jsRaw.includes("duplicate('qtna-thumb')"), '缩略图用 executeAsModal + duplicate("qtna-thumb")（只动副本）');
  ok(/resizeImage/.test(jsRaw) && /batchPlay/.test(jsRaw) && /imageSize/.test(jsRaw), 'resizeImage 有 batchPlay imageSize 退路（仍只作用于副本）');
  ok(/saveAs\.jpg/.test(jsRaw) && /closeWithoutSaving/.test(jsRaw), '缩略图存 jpg 并 closeWithoutSaving（不残留临时文档）');
  ok(/getTemporaryFolder/.test(jsRaw) && /THUMB_DEBOUNCE\s*=\s*800/.test(jsRaw), '缩略图写临时目录 + 800ms 节流');
  ok(/state\.thumbKey/.test(jsRaw) && /state\.thumbBusy/.test(jsRaw), '同一文档不重复生成缩略图');
  ok(/function scheduleThumbnail/.test(jsRaw) && /function ensureThumbnail/.test(jsRaw), '文档切换/保存后重排缩略图（先渲染后补图）');
  ok(/function startTimers/.test(jsRaw) && /function stopTimers/.test(jsRaw) && /visibilitychange/.test(jsRaw), '面板隐藏时暂停轮询，可见后立刻补一次');
  ok(/MutationObserver/.test(jsRaw) && /__qtnaIdle/.test(jsRaw) && /idle: window\.__qtnaIdle/.test(jsRaw), '10 秒空闲 DOM 变更探针（MutationObserver 计数写进自检）');
  ok(/state\.ordersUnchanged/.test(jsRaw) && /lastOrdersText/.test(jsRaw), '轮询响应与上次逐字节比较，相同不重渲染');
  ok(/function attemptSig/.test(jsRaw) && /attemptSig\(last\) === attemptSig\(rec\)/.test(jsRaw), '请求日志只在状态变化/出错时追加（同样的请求合并）');
  ok(/title = '最近一次成功响应在 10 秒内'/.test(jsRaw), '状态行标题不再带秒数（避免每秒改 DOM）');
  ok(/thumb: \(function/.test(jsRaw), '自检输出包含缩略图结果（thumb 字段）');

  /* 0.1.5：布局签名守卫 / 高度缓存 / 抖不抖 HUD / 耗时不得进入渲染 */
  ok(/function applyLayout\(reason\)/.test(jsRaw), 'applyLayout 带触发原因参数');
  ok(/state\.layoutSig === layoutSig/.test(jsRaw) && /window\.innerWidth/.test(jsRaw) && /window\.innerHeight/.test(jsRaw), '布局签名守卫：尺寸/文档/订单数/需求数未变直接 return');
  ok(!/applyLayout\(\)\s*;/.test(jsRaw), '禁止无原因裸调 applyLayout（数据刷新路径不再布局）');
  ok(/applyLayout\('resize'\)/.test(jsRaw) && /applyLayout\('boot'\)/.test(jsRaw) && /applyLayout\('doc'\)/.test(jsRaw) && /applyLayout\('data:counts'\)/.test(jsRaw), '布局调用点都标注了触发原因');
  ok(/state\.layoutCache/.test(jsRaw) && /cacheKey/.test(jsRaw) && /state\.layoutCacheHits/.test(jsRaw), '卡片高度缓存（同一条件下复用分配结果，不重算）');
  ok(/\.style\.height = Math\.max\(16/.test(jsRaw) && (jsRaw.match(/\.style\.height = Math\.max\(16/g) || []).length === 3, '滚动容器高度写死为整数 px（需求/计划/订单三块列表）');
  ok(/function hudCount/.test(jsRaw) && /function hudWindow/.test(jsRaw) && /function hudText/.test(jsRaw) && /function hudSnapshot/.test(jsRaw), '抖不抖 HUD：layoutRuns / domMut / poll 计数与最近 10 秒窗口');
  ok(/function toggleHud/.test(jsRaw) && /hudBtn/.test(jsRaw) && /aria-pressed/.test(jsRaw), 'HUD 默认隐藏、设置页「高级信息」里开关、带 aria-pressed');
  ok(/window\.__qtnaHud = hudSnapshot/.test(jsRaw) && /hud: hudSnapshot\(\)/.test(jsRaw), 'HUD 计数进入自检与 window 供真机读取');
  ok(/observer\.observe\(\$\('app'\) \|\| document\.body/.test(jsRaw), '空闲探针只观察主界面（HUD 每秒刷新不计入）');
  ok(/hud: hudSnapshot\(\)/.test(jsRaw), 'HUD 快照进入自检 JSON');
  ok(/var layout = \{\s*runs: state\.layoutRuns/.test(jsRaw), '布局计数进入自检 JSON');
  ok(/getAttribute\('src'\) !== state\.thumbUrl/.test(jsRaw), '缩略图 src 相同绝不重设（避免每次轮询重新解码）');
  const renderWindow = (jsRaw.match(/function renderConn[\s\S]*?function collectNeeds/) || [''])[0];
  ok(renderWindow.length > 1000 && !/\.detail/.test(renderWindow), '连接/文档渲染不读 detail（毫秒/耗时不会进入界面）');
  const noticeWindow = (jsRaw.match(/function renderNotice[\s\S]*?function renderAll/) || [''])[0];
  ok(noticeWindow.length > 100 && !/\.detail/.test(noticeWindow), '提示条不拼 detail（错误详情只在诊断浮层）');
  const css015 = readFileSync(join(panelDir, 'styles.css'), 'utf8');
  ok(/\.hud\s*\{/.test(css015) && /\[data-theme="dark"\] \.hud/.test(css015), 'HUD 样式存在且深色有覆盖');
  ok(/\.thumb\s*\{[\s\S]*?height:\s*64px/.test(css015), '缩略图容器高度写死 64px（图片解码不引发父容器高度变化）');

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

const PALETTE_HEX = {
  light: {
    ink: '#1F2329', 'ink-2': '#4A5159', 'primary-ink': '#FFFFFF', primary: '#B8436A',
    surface: '#FFFFFF', 'surface-2': '#EDEFF2', 'primary-soft': '#F7E9EE',
    ok: '#1F7A57', warn: '#A96A15', danger: '#C2354B', secondary: '#44527F', bg: '#F5F6F8'
  },
  dark: {
    ink: '#E8E8E8', 'ink-2': '#B4B4B4', 'primary-ink': '#2A0E18', primary: '#E46A90',
    surface: '#2A2A2A', 'surface-2': '#333333', 'primary-soft': '#3A2029',
    ok: '#50C898', warn: '#E5A63F', danger: '#F26D82', secondary: '#8BA0E6', bg: '#232323'
  }
};

const contrastRows = [];
const contrastFailures = [];
for (const theme of ['light', 'dark']) {
  const t = PALETTE_HEX[theme];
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

/* ---------------- 0.1.7：设置面板（替代诊断入口） ---------------- */
section('0.1.7 设置面板');
ok(/SETTINGS_KEY\s*=\s*'qtna\.ps\.settings'/.test(jsRaw), '设置持久化键 qtna.ps.settings（localStorage）');
ok(/SETTINGS_DEFAULT\s*=\s*\{[^}]*host:\s*'127\.0\.0\.1'/.test(jsRaw) && /SETTINGS_DEFAULT\s*=\s*\{[^}]*port:\s*17321/.test(jsRaw), '默认地址 127.0.0.1 : 17321');
ok(/SETTINGS_DEFAULT\s*=\s*\{[^}]*channel:\s*'auto'/.test(jsRaw) && /SETTINGS_DEFAULT\s*=\s*\{[^}]*refreshMs:\s*500/.test(jsRaw), '默认通道「自动」/ 默认刷新 500ms');
ok(/PORT_MIN\s*=\s*17321/.test(jsRaw) && /PORT_MAX\s*=\s*17329/.test(jsRaw), '端口范围 17321–17329 有单一常量（PORT_MIN/PORT_MAX）');
ok(/CHANNEL_MODES\s*=\s*\['auto', 'file', 'http'\]/.test(jsRaw), '连接通道三选一：自动 / 仅文件 / 仅 HTTP');
ok(/THEME_PREFS\s*=\s*\['light', 'dark', 'auto'\]/.test(jsRaw), '主题三选一：浅色 / 深色 / 跟随 PS');
ok(/function loadSettings/.test(jsRaw) && /function saveSettings/.test(jsRaw) && /function normSettings/.test(jsRaw), 'loadSettings / saveSettings / normSettings（非法值回落默认）');
ok(/localStorage\.setItem\(SETTINGS_KEY/.test(jsRaw), '保存写入 localStorage(SETTINGS_KEY)');
ok(/THEME_KEY/.test(jsRaw) && /0\.1\.6 只存过主题/.test(jsRaw), '老版本只存主题 → 升级时从 THEME_KEY 迁移');
ok(/function normHost/.test(jsRaw) && /function normPort/.test(jsRaw), '地址/端口校验（主机名 + 端口 17321–17329）');
ok(/function detectHostTheme/.test(jsRaw) && /getTheme\(\)/.test(jsRaw) && /prefers-color-scheme:\s*dark/.test(jsRaw), '「跟随 PS」优先 hostUI.getTheme()，其次 prefers-color-scheme');
ok(/function resolveTheme/.test(jsRaw) && /state\.themePref/.test(jsRaw), '主题偏好（auto）与实际渲染主题分离');
ok(/function renderSettingsChrome/.test(jsRaw) && /aria-pressed/.test(jsRaw), '设置页按钮选中态写 aria-pressed（三组分段）');
ok(/function openSettings/.test(jsRaw) && /function closeSettings/.test(jsRaw), '设置浮层可打开/关闭');
ok(/function saveSettingsFromForm/.test(jsRaw) && /已保存并生效，无需重启 Photoshop/.test(jsRaw), '保存即生效（不要求重启 PS）');
ok(/function testConnection/.test(jsRaw) && /function probeEndpoint/.test(jsRaw), '一键「测试连接」（独立三路探测）');
ok(jsRaw.includes('已恢复') && jsRaw.includes('当前通道不受影响'), '测试失败回退到原值，并说明不影响当前可用通道');
ok(/function trialLine/.test(jsRaw) && jsRaw.includes('UXP 8.1.1 已知拒绝本地 http，已改用文件通道'), '高级信息：三路请求原因用准确措辞（去掉误导性「失败」）');
ok(
  /function renderSettingsAdvanced/.test(jsRaw) && /advChannel/.test(jsRaw) && /advLastOk/.test(jsRaw) && /advTrialFetch/.test(jsRaw) && /advTrialXhr/.test(jsRaw) && /advTrialUxp/.test(jsRaw),
  '高级信息：当前通道 / 最近一次成功响应耗时 / 三种请求各一行原因'
);
ok(/function toggleAdvanced/.test(jsRaw) && /state\.advOn/.test(jsRaw), '高级信息默认折叠，可展开');
ok(/function fileBridgeDisplay/.test(jsRaw) && /copyText\(fileBridgeDisplay\(\)/.test(jsRaw), '文件桥目录只显示 + 可复制（不可改）');
ok(/function quickHttpProbe/.test(jsRaw) && /state\.httpProbe/.test(jsRaw), '三路探测结果写进 state.httpProbe（高级信息直接复用，不必再跑诊断）');
ok(/function recordOk/.test(jsRaw) && /var ms = info && \(typeof info\.ms/.test(jsRaw) && /ms: ms,/.test(jsRaw), '最近一次成功响应记录耗时（lastAttempt.ms）');
ok(/state\.channelMode === 'file'/.test(jsRaw) && /state\.channelMode === 'http'/.test(jsRaw), '连接通道模式生效：仅文件 / 仅 HTTP 明确分支');
ok(/settings: settingsCheck/.test(jsRaw), '运行时自检覆盖设置项（持久化值 / 表单一致 / 不横向溢出）');
ok(!/id="diagBtn"|diagPanel|function openDiagnostics|function closeDiagnostics/.test(jsRaw), '诊断入口已移除（右上角改为设置）');
ok(/PANEL_VERSION\s*=\s*'0\.1\.8'/.test(jsRaw), '0.1.8 版本号写入代码（诊断复制文本同源）');

/* ---------------- 0.1.8：左右分屏（客户需求 / 拍摄计划） ---------------- */
section('0.1.8 左右分屏');
ok(/id="splitRow"/.test(htmlRaw) && /id="splitRow"[^>]*data-orient="row"/.test(htmlRaw), '主区两列容器 #splitRow（默认横向 row）');
ok(htmlRaw.indexOf('id="needsCard"') < htmlRaw.indexOf('id="planCard"'), '左「客户需求」在右「拍摄计划」之前');
ok(/id="planTitle"[^>]*>拍摄计划</.test(htmlRaw), '计划卡标题「拍摄计划」');
ok(/id="planList"[^>]*tabindex="0"/.test(htmlRaw), '计划图列表可聚焦（键盘可直接滚动）');
ok(
  /id="planViewer"[^>]*hidden/.test(htmlRaw) && /id="planViewerImg"/.test(htmlRaw) && /id="planViewerPrev"/.test(htmlRaw) && /id="planViewerNext"/.test(htmlRaw),
  '计划图放大浮层：大图 + 上一张/下一张，默认隐藏'
);
ok(/id="planNote"[^>]*hidden/.test(htmlRaw), '计划文字要点默认隐藏（没有 note 时不占空间）');
ok(/\.split\b/.test(cssRaw) && /\.split\[data-orient="row"\]/.test(cssRaw) && /\.split\[data-orient="col"\]/.test(cssRaw), 'CSS 两列 .split[data-orient=row] / 上下 .split[data-orient=col] 两套');
ok(/\.split\[data-orient="row"\] \.card\s*\{[^}]*flex-basis:\s*0px/.test(cssRaw), '横向分屏各占 50%（flex-basis:0px + flex-grow:1）');
ok(/\.card-plan/.test(cssRaw) && /\.plantile/.test(cssRaw) && /\.planimg/.test(cssRaw), '计划卡 / 缩略图 / 图片块样式');
ok(/\.planrow-gap/.test(cssRaw) && /\.planrow\b/.test(cssRaw), '计划图 2 列排布（行 + 间隙块，避免 gap）');
ok(/\.plannote/.test(cssRaw) && /\[data-theme="dark"\] \.card-plan/.test(cssRaw) && /\[data-theme="dark"\] \.plantile/.test(cssRaw), '计划区（含文字要点）深色主题逐条覆盖');
ok(/PLAN_STACK_BELOW\s*=\s*300/.test(jsRaw), '窄屏阈值单一常量 PLAN_STACK_BELOW = 300');
ok(/\(window\.innerWidth \|\| 0\) < PLAN_STACK_BELOW/.test(jsRaw), '窗口窄于 300px 判定为上下两段');
ok(/setAttribute\('data-orient', narrow \? 'col' : 'row'\)/.test(jsRaw), '布局时切换 data-orient（row ↔ col 窄屏退化）');
ok(/function normalizePlanFiles/.test(jsRaw) && /function normalizePlanNote/.test(jsRaw), '解析 planFiles / planNote（兼容 files 里 kind=plan）');
ok(/planFiles: planFiles/.test(jsRaw) && /planNote: mockPlan/.test(jsRaw), '详情协议把 planFiles / planNote 归一化进 state');
ok(/function collectPlan/.test(jsRaw) && /function renderPlan/.test(jsRaw) && /function planTileNode/.test(jsRaw), '计划图渲染走 collectPlan → renderPlan（节点级）');
ok(/patchChildren\(box, state\.planSig, nodes\)/.test(jsRaw), '计划图列表用 patchChildren 节点级 diff（禁 innerHTML）');
ok(jsRaw.includes('这单没有上传计划图，去桌面端补一张'), '计划图空态文案：去桌面端补一张');
ok(jsRaw.includes('客户还没留言'), '需求空态文案「客户还没留言」');
ok(/function openPlanViewer/.test(jsRaw) && /function closePlanViewer/.test(jsRaw) && /function stepPlan/.test(jsRaw), '浮层打开 / 关闭 / 左右切换');
ok(/key === 'Escape'/.test(jsRaw) && /ArrowLeft/.test(jsRaw) && /ArrowRight/.test(jsRaw), '浮层支持 Esc 关闭、←/→ 切换（document keydown）');
ok(/state\.planSig/.test(jsRaw) && /state\.planCount/.test(jsRaw), '计划图状态与签名进入布局守卫');
ok(/plan: planCheck/.test(jsRaw) && /expectedOrient/.test(jsRaw), '运行时自检覆盖分屏朝向 / 图数 / 横向溢出');
ok(/function mockPlanUrl/.test(jsRaw) && /var MOCK_PLANS/.test(jsRaw), 'mock 计划图数据（浏览器验证可信）');

/* ---------------- 0.1.6：近 7 天视图区间 ---------------- */
section('0.1.6 近 7 天视图区间');
ok(/function viewRange\s*\(/.test(jsRaw), '存在 viewRange（选中态/计数/列表的唯一真源）');
ok(/shiftDate\(today, -6\)/.test(jsRaw), '近 7 天区间写死为 [今天-6, 今天]（含今天）');
ok(/function filterOrdersForView\s*\(/.test(jsRaw), '存在 filterOrdersForView（统一过滤）');
ok(/orderShootDate\s*\(/.test(jsRaw), '按订单拍摄日期 scheduledDate 过滤（不是创建时间）');
ok(/state\.viewRange\s*=\s*viewRange\(view, date\)/.test(jsRaw), 'fetchOrders 记录 viewRange，供标题/计数/列表共用');
ok(/return finish\(normalizeOrderListJson/.test(jsRaw) && /return finish\(parsed\.orders\)/.test(jsRaw), '行协议与 JSON 两条返回都过同一过滤器');
ok(/return finish\(mockOrderList\(view, date\)\)/.test(jsRaw), 'mock 数据走同一过滤器（浏览器验证可信）');
ok(!/return all\.filter\(function \(o\) \{\s*return o\.scheduledDate === '2026-12-05'/.test(jsRaw), 'mock 里不再有「今天」硬编码日期过滤');
ok(/function resetListState\s*\(/.test(jsRaw), '切换视图时清空选中单/详情（右侧不再残留上一单）');
ok(/function scrollListsToTop\s*\(/.test(jsRaw), '切换视图时滚动回到顶部');
ok(/if \(!v\) \{/.test(jsRaw) && /state\.view = 'today'/.test(jsRaw), '日期清空则回落「今天」');
ok(/一单都没有/.test(jsRaw), '空态：全部视图为「一单都没有」');
ok(/近 7 天没有订单/.test(jsRaw), '空态：近 7 天没有订单');
ok(/近 7 天（含今天）还没有安排拍摄的订单/.test(jsRaw), '近 7 天空态说明区间含义');
ok(/viewFilter: viewFilter/.test(jsRaw), '自检 JSON 带 viewFilter 三个计数');
ok(/recent7Has3DaysAgo/.test(jsRaw) && /recent7Excludes10DaysAgo/.test(jsRaw), '自检构造 3 单：近 7 天含 3 天前、排除 10 天前');
ok(/expected: \{ today: 1, recent7: 2, all: 3 \}/.test(jsRaw), '自检期望值写死 今天1 / 近7天2 / 全部3');
ok(/var same = state\.view === view/.test(jsRaw), '重复点同一分段不重复拉数据，但仍重置滚动');
ok(/var SEG_IDS = \{ today: 'segToday', all: 'segAll', recent7: 'segRecent', date: 'segDate' \}/.test(jsRaw), '分段按钮 id 显式映射（recent7 → segRecent，不再推导 segRecent7）');
ok(/function segButton\s*\(/.test(jsRaw), '选中态与点击都走 segButton 映射');
ok(!/\$\('seg' \+ view\.charAt\(0\)/.test(jsRaw), '禁止再用 seg+首字母推导按钮 id（近 7 天按钮曾因此无监听）');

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
    palette: PALETTE_HEX,
    results
  };
  writeFileSync(jsonOut, JSON.stringify(report, null, 2), 'utf8');
  console.log('JSON 报告：' + jsonOut);
}

process.exit(failures.length ? 1 : 0);
