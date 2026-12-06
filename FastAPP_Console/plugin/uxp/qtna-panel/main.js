/* 两小只摄影 · Photoshop UXP 面板主逻辑
 * 原生 JS，无构建链。数据源：本机桌面端桥 http://127.0.0.1:17321
 *   列表 GET /plugin/orders?...   桥强制返回行协议（TAB 分隔，首行 qtna-lines）
 *   详情 GET /plugin/orders/:id   返回 JSON 紧凑包 {data:{order,files,selections,messages}}
 * 浏览器预览：index.html?mock=1（内置假数据）&theme=light|dark
 */
(function () {
  'use strict';

  var PANEL_VERSION = '0.1.8';
  var BRIDGE_HOSTS = ['127.0.0.1', 'localhost'];
  var BRIDGE_PORTS = [17321, 17322, 17323, 17324, 17325, 17326, 17327, 17328, 17329];
  var PROBE_TIMEOUT = 1500;
  var THEME_KEY = 'qtna.ps.theme';
  var SETTINGS_KEY = 'qtna.ps.settings';
  var PORT_MIN = 17321;
  var PORT_MAX = 17329;
  var CHANNEL_MODES = ['auto', 'file', 'http'];
  var THEME_PREFS = ['light', 'dark', 'auto'];
  var REFRESH_MS_OPTIONS = [200, 500, 1000];
  var REFRESH_MS_DEFAULT = 500;
  var SETTINGS_DEFAULT = { host: '127.0.0.1', port: 17321, channel: 'auto', theme: 'light', refreshMs: 500 };
  var POLL_CONN_MS = 3000; /* 状态轮询：只改文本节点，绝不重排布局 */
  var CONN_TTL_MS = 10000; /* 只有「最近一次成功响应」在 10s 内才显示已连接 */
  var FILE_BRIDGE_REL = 'QTNA/bridge';
  var NEEDS_LIMIT = 20;
  var WARM_LIMIT = 12;
  var PLAN_STACK_BELOW = 300; /* 面板窄于此宽度：左右分屏退化为上下两段 */
  var PLAN_LIMIT = 24; /* 单张计划图最多展示 24 张缩略图 */
  var APP_DIR = 'D:\\Saas(DeepSeek)\\FastAPP_Console';

  var STATUS_ZH = {
    pending_deposit: '待付定金',
    waiting_shoot: '待拍摄',
    copying: '拷贝中',
    copied: '已拷贝',
    selecting: '选片中',
    retouch_review: '修图确认',
    pending_balance: '待付尾款',
    delivered: '已交付',
    cancelled: '已取消'
  };

  var params = readQuery();
  var useMock = params.mock === '1';

  var state = {
    view: 'today',
    date: todayStr(),
    theme: 'light',
    orders: [],
    selectedId: null,
    autoSelected: false,
    detailCache: {},
    detailLoading: {},
    detailError: {},
    warmDone: false,
    warmRunning: false,
    doc: null,
    docKey: null,
    thumbUrl: '',
    thumbError: '',
    thumbKey: '',
    thumbBusy: false,
    thumbTimer: 0,
    connSig: '',
    layoutSig: '',
    layoutRuns: 0,
    layoutSkips: 0,
    layoutReason: '',
    layoutLastReason: '',
    layoutCache: {},
    layoutCacheHits: 0,
    layoutReasons: [],
    layoutCounts: '',
    needsCount: 0,
    planCount: 0,
    planSig: '',
    planViewerOn: false,
    planIndex: 0,
    matchOn: false,
    hudOn: false,
    domMut: 0,
    pollCount: 0,
    lastOrdersText: '',
    ordersUnchanged: false,
    docMatchOrder: null,
    docMatchDone: false,
    conn: 'idle',
    connDetail: '',
    lastAttempt: null,
    channel: '',
    fileDir: null,
    fileDirPath: '',
    fileDirError: '',
    fileDirPromise: null,
    pollingConn: false,
    bridgeVersion: '',
    host: '127.0.0.1',
    port: 0,
    transport: '',
    attempts: [],
    discovery: null,
    discoveryPromise: null,
    diag: null,
    diagText: '',
    loading: true,
    error: null,
    notice: null,
    noticeTimer: null,
    seq: 0,
    selfcheck: null,
    /* 0.1.7 设置：settings 是持久化偏好，channelMode 是生效的通道模式，
       settingsOn/advOn 只控制浮层与「高级信息」的展开状态。 */
    settings: null,
    channelMode: 'auto',
    refreshMs: REFRESH_MS_DEFAULT,
    settingsOn: false,
    advOn: false,
    testResult: null,
    testProbe: null,
    httpProbe: null,
    form: null
  };

  state.settings = loadSettings();
  state.channelMode = state.settings.channel;
  state.refreshMs = state.settings.refreshMs;
  state.host = state.settings.host;
  state.port = state.settings.port;

  /* ================= 基础工具 ================= */

  function $(id) {
    return document.getElementById(id);
  }

  function show(el) {
    if (el) el.removeAttribute('hidden');
  }

  function hide(el) {
    if (el) el.setAttribute('hidden', '');
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      if (c === '&') return '&amp;';
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '"') return '&quot;';
      return '&#39;';
    });
  }

  function nz(v) {
    if (v == null) return '';
    var s = String(v).trim();
    return s === '-' ? '' : s;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function delay(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function readQuery() {
    var out = {};
    var search = (window.location && window.location.search) || '';
    if (search.charAt(0) === '?') search = search.slice(1);
    if (!search) return out;
    search.split('&').forEach(function (pair) {
      if (!pair) return;
      var idx = pair.indexOf('=');
      var k = idx < 0 ? pair : pair.slice(0, idx);
      var v = idx < 0 ? '' : pair.slice(idx + 1);
      try {
        out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) {
        out[k] = v;
      }
    });
    return out;
  }

  function isValidDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }

  function fmtMonthDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? m[2] + '-' + m[3] : '';
  }

  function fmtTime(s) {
    if (!s) return '—';
    var str = String(s);
    var d = new Date(str);
    if (!isNaN(d.getTime())) {
      return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(str);
    return m ? m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] : str.slice(0, 16);
  }

  function fmtOrderTime(o) {
    var md = fmtMonthDay(o.scheduledDate);
    var slot = nz(o.slotRange) || nz(o.slotStart);
    var start = slot.split('-')[0];
    if (!md && !start) return '—';
    return md + (start ? ' ' + start : '');
  }

  function timeValue(s) {
    var t = new Date(String(s || '')).getTime();
    return isNaN(t) ? 0 : t;
  }

  function normalizeFileName(name) {
    var s = String(name == null ? '' : name).replace(/\\/g, '/').trim();
    var idx = s.lastIndexOf('/');
    if (idx >= 0) s = s.slice(idx + 1);
    return s.toLowerCase();
  }

  function num(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'object' && typeof v.value === 'number') return v.value;
    var n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  }

  function closestAttr(node, attr) {
    var cur = node;
    while (cur && cur !== document && typeof cur.getAttribute === 'function') {
      if (cur.getAttribute(attr) != null) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  function BridgeError(kind, message) {
    this.kind = kind;
    this.message = message || kind;
    this.name = 'BridgeError';
  }
  BridgeError.prototype = Object.create(Error.prototype);

  /* ================= 本地设置（0.1.7） =================
   * 设置项全部持久化在 localStorage 的 qtna.ps.settings 单键 JSON 里：
   *   host 桌面端主机 / port 端口（限 17321–17329）/ channel 通道模式（auto|file|http）
   *   theme 主题偏好（light|dark|auto=跟随 PS）/ refreshMs 刷新间隔（200|500|1000）
   * 非法/缺省字段回落到默认值；0.1.6 只存过主题，老用户升级时迁移 THEME_KEY。
   */
  function normHost(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^[A-Za-z0-9.\-]{1,64}$/.test(s)) return '';
    return s;
  }

  function normPort(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d{5}$/.test(s)) return 0;
    var n = parseInt(s, 10);
    if (isNaN(n) || n < PORT_MIN || n > PORT_MAX) return 0;
    return n;
  }

  function normSettings(raw) {
    var out = {
      host: SETTINGS_DEFAULT.host,
      port: SETTINGS_DEFAULT.port,
      channel: SETTINGS_DEFAULT.channel,
      theme: SETTINGS_DEFAULT.theme,
      refreshMs: SETTINGS_DEFAULT.refreshMs
    };
    if (raw && typeof raw === 'object') {
      var h = normHost(raw.host);
      if (h) out.host = h;
      var p = normPort(raw.port);
      if (p) out.port = p;
      if (CHANNEL_MODES.indexOf(raw.channel) >= 0) out.channel = raw.channel;
      if (THEME_PREFS.indexOf(raw.theme) >= 0) out.theme = raw.theme;
      var ms = Number(raw.refreshMs);
      if (REFRESH_MS_OPTIONS.indexOf(ms) >= 0) out.refreshMs = ms;
    }
    return out;
  }

  function loadSettings() {
    var saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    } catch (e) {
      saved = null;
    }
    var out = normSettings(saved);
    if (!saved) {
      /* 0.1.6 及更早只存了主题：老用户升级时沿用，不被默认浅色覆盖 */
      try {
        var legacy = localStorage.getItem(THEME_KEY);
        if (legacy === 'dark' || legacy === 'light') out.theme = legacy;
      } catch (e2) {}
    }
    return out;
  }

  function saveSettings(next) {
    state.settings = normSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    } catch (e) {}
    return state.settings;
  }

  /* ================= 主题（浅 / 深 / 跟随 PS） ================= */

  function detectHostTheme() {
    try {
      if (typeof require === 'function') {
        var uxp = require('uxp');
        var hu = uxp && uxp.hostUI;
        if (hu) {
          var t = typeof hu.getTheme === 'function' ? hu.getTheme() : hu.theme;
          if (t) {
            var s = String(t).toLowerCase();
            if (s === 'light' || s === 'lightest') return 'light';
            if (s === 'dark' || s === 'darkest' || s === 'medium') return 'dark';
          }
        }
      }
    } catch (e) {}
    try {
      if (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    } catch (e2) {}
    return 'light';
  }

  function resolveTheme(pref) {
    if (pref === 'auto') return detectHostTheme();
    return pref === 'dark' ? 'dark' : 'light';
  }

  function loadTheme() {
    if (params.theme === 'dark' || params.theme === 'light') return params.theme;
    return state.settings ? state.settings.theme : SETTINGS_DEFAULT.theme;
  }

  function applyTheme(pref) {
    var p = THEME_PREFS.indexOf(pref) >= 0 ? pref : SETTINGS_DEFAULT.theme;
    state.themePref = p;
    state.theme = resolveTheme(p);
    document.documentElement.setAttribute('data-theme', state.theme);
    var btn = $('themeBtn');
    if (btn) {
      var dark = state.theme === 'dark';
      btn.textContent = dark ? '☀' : '☾';
      var label = dark ? '切换到浅色主题' : '切换到深色主题';
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
    try {
      localStorage.setItem(THEME_KEY, state.theme);
    } catch (e) {}
  }

  /* ================= 桌面端桥 ================= */

  /* ---------- 网络传输层：fetch → XMLHttpRequest → require('uxp').network ----------
   * UXP 对本地 http 的 fetch 实现因 PS 版本而异，可能被直接拦掉；
   * 三种方式依次尝试，每一步的 name/message/status 都记进 state.attempts，
   * 设置 → 高级信息里可一键复制这些原始错误。
   */

  function bridgeBase() {
    return 'http://' + (state.host || '127.0.0.1') + ':' + (state.port || BRIDGE_PORTS[0]);
  }

  function attemptSig(rec) {
    return [rec && rec.transport, rec && rec.url, rec && rec.ok ? 'ok' : 'err',
      rec && rec.status, rec && rec.errorName].join('|');
  }

  function recordAttempt(rec) {
    state.lastAttemptAt = Date.now();
    var last = state.attempts.length ? state.attempts[state.attempts.length - 1] : null;
    if (last && attemptSig(last) === attemptSig(rec)) {
      /* 同样的请求重复成功/失败：只更新耗时与时间，不追加日志（真机抽动证据之一就是日志被反复追加） */
      last.ms = rec.ms;
      last.at = rec.at;
      return;
    }
    state.attempts.push(rec);
    if (state.attempts.length > 60) state.attempts.shift();
  }

  function errName(err) {
    return (err && (err.name || (err.constructor && err.constructor.name))) || 'Error';
  }

  function errMsg(err) {
    return (err && err.message) || String(err);
  }

  function transportFetch(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('fetch timeout ' + timeoutMs + 'ms'));
      }, timeoutMs);
      function fail(err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err || new Error('fetch failed'));
      }
      try {
        fetch(url, { method: 'GET', headers: { Accept: 'application/json' } }).then(function (res) {
          if (settled) return;
          res.text().then(function (text) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ status: res.status, ok: !!res.ok, text: text });
          }, fail);
        }, fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  function transportXhr(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var xhr = null;
      function fin(fn, arg) {
        if (settled) return;
        settled = true;
        fn(arg);
      }
      try {
        xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.timeout = timeoutMs;
        try {
          xhr.setRequestHeader('Accept', 'application/json');
        } catch (e) {}
        xhr.onload = function () {
          fin(resolve, { status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, text: xhr.responseText || '' });
        };
        xhr.onerror = function () {
          fin(reject, new Error('xhr network error' + (xhr.status ? ' status=' + xhr.status : '')));
        };
        xhr.ontimeout = function () {
          fin(reject, new Error('xhr timeout ' + timeoutMs + 'ms'));
        };
        xhr.onabort = function () {
          fin(reject, new Error('xhr aborted'));
        };
        xhr.send();
      } catch (e) {
        fin(reject, e);
      }
    });
  }

  function transportUxpNetwork(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var net = null;
      try {
        if (typeof require !== 'function') throw new Error('require 不可用');
        var uxp = require('uxp');
        net = uxp && uxp.network;
      } catch (e) {
        reject(new Error('require("uxp").network 不可用：' + errMsg(e)));
        return;
      }
      var fn = net && (typeof net.fetch === 'function' ? net.fetch : net.default && typeof net.default.fetch === 'function' ? net.default.fetch : null);
      if (!fn) {
        reject(new Error('require("uxp").network.fetch 不存在'));
        return;
      }
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('uxp.network timeout ' + timeoutMs + 'ms'));
      }, timeoutMs);
      function fail(err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
      try {
        fn.call(net, url, { method: 'GET', headers: { Accept: 'application/json' } }).then(function (res) {
          if (settled) return;
          res.text().then(function (text) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ status: res.status, ok: !!res.ok, text: text });
          }, fail);
        }, fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  var TRANSPORTS = { fetch: transportFetch, xhr: transportXhr, uxp: transportUxpNetwork };

  function requestChain(url, timeoutMs, failKind) {
    var order = ['fetch', 'xhr', 'uxp'];
    var timeout = timeoutMs || 6000;
    var attempts = [];
    var t0 = Date.now();
    function attemptAt(i) {
      if (i >= order.length) {
        var names = attempts.map(function (a) {
          return a.transport + '(' + a.errorName + ')';
        }).join(' / ');
        var agg = new BridgeError(failKind || 'desktop_off', '三种请求方式都失败：' + names);
        agg.attempts = attempts;
        agg.httpBlocked = attempts.length > 0 && attempts.every(function (a) {
          return /NetworkError|network error|failed to fetch/i.test(a.errorName + ' ' + a.errorMessage);
        });
        return Promise.reject(agg);
      }
      var name = order[i];
      var fn = TRANSPORTS[name];
      var ts = Date.now();
      return fn(url, i === 0 ? timeout : Math.min(timeout, 4000)).then(function (res) {
        var rec = { transport: name, url: url, ok: true, status: res.status, ms: Date.now() - ts, errorName: '', errorMessage: '' };
        attempts.push(rec);
        recordAttempt(rec);
        return { transport: name, url: url, status: res.status, ok: res.ok, text: res.text, attempts: attempts, totalMs: Date.now() - t0 };
      }, function (err) {
        var rec = { transport: name, url: url, ok: false, status: 0, ms: Date.now() - ts, errorName: errName(err), errorMessage: errMsg(err) };
        attempts.push(rec);
        recordAttempt(rec);
        return attemptAt(i + 1);
      });
    }
    return attemptAt(0).then(function (r) {
      if (state.transport !== r.transport) state.transport = r.transport;
      return r;
    });
  }

  /* ---------- 状态判定：只认「最近一次成功响应」 ----------
   * 真机证据：UXP 把 fetch/xhr 全部拦掉（Manifest entry not found），
   * 但旧代码把「端口发现成功 / HTTP 200 / 登录态」等旁路信号当成已连接，状态行误报。
   * 现在只有 recordOk() 写入 lastAttempt={ok:true,...}，renderConn() 再叠加 10s TTL。
   */
  function recordOk(transport, info) {
    var host = (info && info.host) || state.host || '127.0.0.1';
    var port = (info && info.port) || state.port || BRIDGE_PORTS[0];
    var ms = info && (typeof info.ms === 'number' ? info.ms : typeof info.totalMs === 'number' ? info.totalMs : 0);
    state.lastAttempt = {
      ok: true,
      at: Date.now(),
      ms: ms,
      transport: transport || '',
      host: host,
      port: port,
      kind: '',
      detail: ''
    };
    state.conn = 'ok';
    state.connDetail = '';
    state.channel = transport === 'file' ? 'file' : 'http';
    state.host = host;
    state.port = port;
    if (info && info.version) state.bridgeVersion = info.version;
  }

  function recordFail(kind, detail) {
    kind = kind || 'error';
    state.lastAttempt = {
      ok: false,
      at: Date.now(),
      transport: '',
      host: state.host || '127.0.0.1',
      port: state.port || BRIDGE_PORTS[0],
      kind: kind,
      detail: detail || ''
    };
    state.conn = kind === 'desktop_off' || kind === 'http_blocked' || kind === 'timeout'
      ? 'off'
      : kind === 'not_logged_in'
        ? 'unauth'
        : 'error';
    state.connDetail = detail || '';
  }

  function connReasonText(kind) {
    if (kind === 'desktop_off') return '桌面端没开';
    if (kind === 'http_blocked') return '当前 Photoshop 不允许本地 http';
    if (kind === 'not_logged_in') return '桌面端还没登录';
    if (kind === 'forbidden') return '桌面端来源校验没通过';
    if (kind === 'backend_unreachable') return '桌面端连不上服务器';
    if (kind === 'timeout') return '桌面端响应超时';
    if (kind === 'bad_response') return '读不懂桌面端返回';
    if (kind === 'file_unavailable') return '文件桥不可用';
    return '桌面端连接异常';
  }

  /* ---------- 通道 B：文件桥（%LOCALAPPDATA%\QTNA\bridge\） ----------
   * 真机 UXP 对本地 http 的 fetch/xhr 都返回 Permission denied，localFileSystem
   * 是 manifest 已声明的 fullAccess，稳定可用：
   *   面板写 req-<id>.json → 桌面端 200ms 轮询执行 → 写 res-<id>.json → 面板读回并删除。
   */
  function uxpLocalFS() {
    try {
      if (typeof require !== 'function') return null;
      var uxp = require('uxp');
      return (uxp && uxp.storage && uxp.storage.localFileSystem) || null;
    } catch (e) {
      state.fileDirError = 'require("uxp").storage 不可用：' + errMsg(e);
      return null;
    }
  }

  function fileUrlOf(p) {
    var q = String(p).replace(/\\/g, '/');
    if (q.charAt(0) !== '/') q = '/' + q;
    var segs = q.split('/');
    for (var i = 1; i < segs.length; i++) segs[i] = encodeURIComponent(segs[i]);
    return 'file://' + segs.join('/');
  }

  function fileBridgeCandidates() {
    if (state.fileDirPromise) return state.fileDirPromise;
    var fs = uxpLocalFS();
    if (!fs) return Promise.resolve([]);
    state.fileDirPromise = new Promise(function (resolve) {
      var done = function (list) {
        state.fileDirPaths = list;
        resolve(list);
      };
      fs.getDataFolder().then(function (folder) {
        var candidates = [];
        var np = (folder && (folder.nativePath || folder.nativePathStr)) || '';
        if (np) {
          var norm = String(np).replace(/\\/g, '/');
          var m = norm.match(/^(.*?)\/AppData\//i);
          if (m) {
            candidates.push(m[1] + '/AppData/Local/' + FILE_BRIDGE_REL.replace(/\//g, '\\'));
          }
          candidates.push(String(np).replace(/[\\\/]+$/, '') + '\\bridge');
        }
        done(candidates);
      }, function (err) {
        state.fileDirError = 'getDataFolder 失败：' + errMsg(err);
        done([]);
      });
    });
    return state.fileDirPromise;
  }

  function openFolderSafe(fs, path) {
    var url = fileUrlOf(path);
    function attempt(fn) {
      return new Promise(function (resolve) {
        try {
          fn(url).then(function (f) { resolve(f || null); }, function () { resolve(null); });
        } catch (e) { resolve(null); }
      });
    }
    var p1 = typeof fs.createEntryWithUrl === 'function'
      ? attempt(function (u) { return fs.createEntryWithUrl(u, { create: true, type: 'folder' }); })
      : Promise.resolve(null);
    return p1.then(function (folder) {
      if (folder) return folder;
      return attempt(function (u) { return fs.getEntryWithUrl(u, { create: true }); }).then(function (f2) {
        return f2 || attempt(function (u) { return fs.getEntryWithUrl(u); });
      });
    });
  }

  function fileBridgeDir() {
    if (state.fileDir) return Promise.resolve(state.fileDir);
    return fileBridgeCandidates().then(function (candidates) {
      if (!candidates.length) {
        throw new BridgeError('file_unavailable', state.fileDirError || 'require("uxp").storage 不可用，文件桥不可用');
      }
      var fs = uxpLocalFS();
      var i = 0;
      function tryNext() {
        if (i >= candidates.length) {
          throw new BridgeError('file_unavailable', '无法创建文件桥目录：' + candidates.join(' | ') + (state.fileDirError ? '（' + state.fileDirError + '）' : ''));
        }
        var path = candidates[i++];
        return openFolderSafe(fs, path).then(function (folder) {
          if (!folder) return tryNext();
          state.fileDir = folder;
          state.fileDirPath = path;
          return folder;
        }, function () { return tryNext(); });
      }
      return Promise.resolve().then(tryNext);
    });
  }

  function bridgeSleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function fileBridgeGet(path, timeoutMs) {
    var timeout = timeoutMs || 5000;
    return fileBridgeDir().then(function (dir) {
      var id = 'ps-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
      var reqName = 'req-' + id + '.json';
      var resName = 'res-' + id + '.json';
      var t0 = Date.now();
      var reqText = JSON.stringify({ id: id, at: Date.now(), action: 'get', client: 'ps', url: path });
      function cleanup() {
        return dir.getEntry(reqName).then(function (f) { return f ? f.delete() : null; }, function () { return null; });
      }
      function poll() {
        if (Date.now() - t0 > timeout) {
          throw new BridgeError('timeout', '文件桥 ' + timeout + 'ms 没等到桌面端响应（目录 ' + state.fileDirPath + '）');
        }
        return bridgeSleep(120).then(function () {
          return dir.getEntry(resName).then(function (resFile) {
            return resFile.read().then(function (txt) {
              var del = resFile.delete();
              return del.then(function () { return txt; }, function () { return txt; });
            });
          }, function () { return poll(); });
        });
      }
      function afterRead(txt) {
        var body = null;
        try { body = JSON.parse(String(txt)); } catch (e) {
          throw new BridgeError('bad_response', '文件桥返回不是 JSON');
        }
        var ms = Date.now() - t0;
        recordAttempt({ transport: 'file', url: path, ok: !!body.ok, status: body.status || 0, ms: ms, errorName: '', errorMessage: '' });
        if (!body.ok) throw new BridgeError(classifyStatus(body.status || 500), '文件桥 HTTP ' + (body.status || 0));
        return { status: body.status || 200, ok: true, text: String(body.body || ''), transport: 'file', ms: ms };
      }
      return dir.createFile(reqName, { overwrite: true }).then(function (file) {
        return file.write(reqText);
      }).then(function () {
        return poll().then(function (txt) {
          return cleanup().then(function () { return afterRead(txt); });
        }, function (err) {
          return cleanup().then(function () { throw err; });
        });
      }, function (err) {
        throw new BridgeError('file_unavailable', '写文件桥请求失败：' + errMsg(err) + '（目录 ' + state.fileDirPath + '）');
      });
    });
  }

  function bridgeGet(path, timeoutMs) {
    if (useMock) return Promise.reject(new BridgeError('mock', 'mock 模式不发真实请求'));
    /* 0.1.7：通道模式决定要不要降级；「仅 HTTP」不再偷偷改用文件桥 */
    if (state.channelMode === 'file' || state.channel === 'file') {
      return fileBridgeGet(path, timeoutMs || 5000).then(function (r) {
        state.transport = 'file';
        return r;
      });
    }
    var url = bridgeBase() + path;
    return requestChain(url, timeoutMs || 6000).then(function (r) {
      if (!r.ok) throw new BridgeError(classifyStatus(r.status), 'HTTP ' + r.status + ' ' + path);
      recordOk(r.transport, { host: state.host, port: state.port, version: state.bridgeVersion, totalMs: r.totalMs });
      return { status: r.status, ok: r.ok, text: r.text, transport: r.transport, ms: r.totalMs };
    }, function (err) {
      if (state.channelMode === 'http') {
        recordFail(err && err.kind ? err.kind : 'desktop_off', attemptSummary(err));
        renderConn();
        throw err;
      }
      /* 通道 A 失败：自动降级到文件桥；文件桥成功就切通道并记住成功响应 */
      return fileBridgeGet(path, 4000).then(function (r) {
        state.transport = 'file';
        recordOk('file', { host: state.host, port: state.port, version: state.bridgeVersion, totalMs: r.ms });
        return r;
      }, function (fileErr) {
        recordFail(err && err.kind ? err.kind : 'desktop_off', attemptSummary(err) + ' / file:' + errName(fileErr) + ' ' + errMsg(fileErr));
        renderConn();
        throw err;
      });
    });
  }

  function probeHostPort(host, port) {
    var url = 'http://' + host + ':' + port + '/plugin/ping';
    return requestChain(url, PROBE_TIMEOUT).then(function (r) {
      if (!r.ok) throw new BridgeError(classifyStatus(r.status), 'ping HTTP ' + r.status);
      var json = null;
      try {
        json = JSON.parse(String(r.text || '').replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new BridgeError('bad_response', 'ping 返回不是 JSON');
      }
      if (!json || json.ok !== true) throw new BridgeError('bad_response', 'ping 返回 ok!==true');
      return { host: host, port: port, version: json.version || '', transport: r.transport, body: String(r.text || '').slice(0, 400), totalMs: r.totalMs };
    });
  }

  /* 端口发现：桌面端可能不在 17321（会顺延 17322–17329），127.0.0.1 与 localhost 都试 */
  function discoverBridge() {
    if (useMock) {
      return Promise.resolve({ host: '127.0.0.1', port: 17321, version: 'mock', transport: 'mock', body: '{"ok":true,"version":"mock"}', totalMs: 0 });
    }
    if (state.discoveryPromise) return state.discoveryPromise;
    var t0 = Date.now();
    var log = [];
    state.discovery = log;
    var hosts = BRIDGE_HOSTS.slice();
    var ports = BRIDGE_PORTS.slice();
    var hostIdx = 0;
    var portIdx = 0;
    var promise = new Promise(function (resolve, reject) {
      function next() {
        if (Date.now() - t0 > 15000) {
          reject(new BridgeError('desktop_off', '15 秒内没有找到桌面端（17321–17329 / localhost）'));
          return;
        }
        if (hostIdx >= hosts.length) {
          reject(new BridgeError('desktop_off', '17321–17329（127.0.0.1 与 localhost）都没有桌面端'));
          return;
        }
        var host = hosts[hostIdx];
        var port = ports[portIdx];
        probeHostPort(host, port).then(function (r) {
          log.push({ host: host, port: port, ok: true, version: r.version, transport: r.transport, ms: r.totalMs });
          resolve(r);
        }, function (err) {
          log.push({ host: host, port: port, ok: false, errorName: errName(err), errorMessage: errMsg(err), httpBlocked: !!err.httpBlocked });
          portIdx++;
          if (portIdx >= ports.length) {
            hostIdx++;
            portIdx = 0;
          }
          next();
        });
      }
      next();
    });
    state.discoveryPromise = promise.then(function (r) {
      state.discoveryPromise = null;
      return r;
    }, function (e) {
      state.discoveryPromise = null;
      throw e;
    });
    return state.discoveryPromise;
  }

  function classifyStatus(status) {
    if (status === 401) return 'not_logged_in';
    if (status === 403) return 'forbidden';
    if (status === 502 || status === 503) return 'backend_unreachable';
    if (status === 404) return 'bad_response';
    return 'http_' + status;
  }

  function attemptSummary(err) {
    var list = (err && err.attempts) || state.attempts.slice(-4);
    if (!list || !list.length) return '';
    return list.map(function (a) {
      return a.transport + ':' + (a.ok ? 'ok' : (a.errorName || 'error') + (a.status ? ' ' + a.status : ''));
    }).join(' / ');
  }

  function errorCopy(kind) {
    if (kind === 'desktop_off') {
      return { kind: kind, text: '桌面端没开', hint: '打开「两小只摄影」桌面端后点刷新；还不行到设置 → 高级信息复制诊断发给工作室。' };
    }
    if (kind === 'http_blocked') {
      return {
        kind: kind,
        text: '当前 Photoshop 不允许本地 http',
        hint: 'fetch / XMLHttpRequest / uxp.network 三种请求都被拦下了。可以到设置 → 连接通道改「仅文件」；设置页高级信息可复制诊断结果。'
      };
    }
    if (kind === 'not_logged_in') {
      return { kind: kind, text: '桌面端还没登录', hint: '在桌面端登录工作室账号，再点刷新。' };
    }
    if (kind === 'forbidden') {
      return { kind: kind, text: '桌面端拒绝了请求', hint: '桌面端的来源校验没通过，重启桌面端后再试。' };
    }
    if (kind === 'backend_unreachable') {
      return { kind: kind, text: '桌面端连不上服务器', hint: '检查网络后点刷新；桌面端状态栏会显示具体原因。' };
    }
    if (kind === 'timeout') {
      return { kind: kind, text: '桌面端响应超时', hint: '稍等再点刷新；如果一直超时，重启桌面端。' };
    }
    if (kind === 'bad_response') {
      return { kind: kind, text: '读不懂桌面端返回', hint: '桌面端版本可能太旧，升级桌面端后再试。' };
    }
    return { kind: kind, text: '桌面端连接异常', hint: '重启桌面端后点刷新；还不行就来问工作室。' };
  }

  function probeTransport(name, host, port, timeoutMs) {
    var url = 'http://' + host + ':' + port + '/plugin/ping';
    var ts = Date.now();
    return TRANSPORTS[name](url, timeoutMs).then(function (res) {
      if (!res.ok) throw new BridgeError(classifyStatus(res.status), 'HTTP ' + res.status);
      var json = null;
      try {
        json = JSON.parse(String(res.text || '').replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new BridgeError('bad_response', 'ping 返回不是 JSON');
      }
      if (!json || json.ok !== true) throw new BridgeError('bad_response', 'ping 返回 ok!==true');
      var ms = Date.now() - ts;
      recordOk(name, { host: host, port: port, version: json.version || '', totalMs: ms });
      return { host: host, port: port, version: json.version || '', transport: name, totalMs: ms };
    });
  }

  /* 启动探测通道 A 的预算：三种 transport 合计 ≤1.5s，失败立即降级到文件桥。
     0.1.7：顺手把三路各自的 ok/耗时/错误名记进 state.httpProbe，设置页「高级信息」
     和「三种请求的失败原因」直接读它，不必再跑一次诊断。 */
  function quickHttpProbe() {
    var order = ['fetch', 'xhr', 'uxp'];
    var t0 = Date.now();
    var probe = [];
    function attempt(i) {
      if (i >= order.length || Date.now() - t0 > 1500) {
        state.httpProbe = probe;
        var err = new BridgeError('http_blocked', 'http 三路探测 1.5s 内均未通过');
        err.attempts = probe.slice();
        return Promise.reject(err);
      }
      var host = state.host || '127.0.0.1';
      var port = state.port || BRIDGE_PORTS[0];
      var ts = Date.now();
      return probeTransport(order[i], host, port, 700).then(function (r) {
        probe.push({ transport: order[i], ok: true, status: 200, ms: Date.now() - ts, errorName: '', errorMessage: '' });
        state.httpProbe = probe;
        r.totalMs = Date.now() - t0;
        return r;
      }, function (err) {
        probe.push({ transport: order[i], ok: false, status: 0, ms: Date.now() - ts, errorName: errName(err), errorMessage: errMsg(err) });
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function fileBridgePing(timeoutMs) {
    var t0 = Date.now();
    return fileBridgeGet('/plugin/ping', timeoutMs || 2000).then(function (res) {
      var json = null;
      try { json = JSON.parse(String(res.text || '')); } catch (e) {
        throw new BridgeError('bad_response', '文件桥 ping 返回不是 JSON');
      }
      if (!json || json.ok !== true) throw new BridgeError('bad_response', '文件桥 ping 返回 ok!==true');
      return { port: Number(json.port) || state.port || BRIDGE_PORTS[0], version: json.version || '', ms: Date.now() - t0 };
    });
  }

  function initChannel() {
    if (useMock) {
      state.transport = 'mock';
      /* 浏览器预览对齐真机最终状态：本地 http 被 UXP 拦下后走的是文件桥 */
      recordOk('file', { host: '127.0.0.1', port: 17321, version: 'mock', totalMs: 0 });
      return Promise.resolve('file');
    }
    var mode = state.channelMode || 'auto';
    /* 仅文件：绝不发起本地 http 请求（真机 UXP 8.1.1 对本地 http 的拒绝会刷日志） */
    if (mode === 'file') {
      return fileBridgePing(2500).then(function (r) {
        state.transport = 'file';
        recordOk('file', { host: state.host || '127.0.0.1', port: r.port, version: r.version, totalMs: r.ms });
        renderConn();
        return 'file';
      }, function (err) {
        state.channel = '';
        recordFail('file_unavailable', '仅文件通道：' + errName(err) + ' ' + errMsg(err));
        renderConn();
        throw new BridgeError('file_unavailable', '文件桥连不上：' + errMsg(err));
      });
    }
    /* 仅 HTTP：失败就报错，不偷偷降级（方便用户在「测试连接」里定位地址问题） */
    if (mode === 'http') {
      if (state.channel === 'http' && state.lastAttempt && state.lastAttempt.ok && Date.now() - state.lastAttempt.at <= CONN_TTL_MS) {
        return Promise.resolve('http');
      }
      return quickHttpProbe().then(function (r) {
        state.transport = r.transport;
        recordOk(r.transport, r);
        renderConn();
        return 'http';
      }, function (err) {
        state.channel = '';
        recordFail(err && err.kind ? err.kind : 'http_blocked', attemptSummary(err));
        renderConn();
        throw err;
      });
    }
    if (state.channel === 'http' && state.lastAttempt && state.lastAttempt.ok && Date.now() - state.lastAttempt.at <= CONN_TTL_MS) {
      return Promise.resolve('http');
    }
    if (state.channel === 'file') {
      return fileBridgePing(2000).then(function (r) {
        recordOk('file', { host: state.host, port: r.port, version: r.version, totalMs: r.ms });
        return 'file';
      }, function () {
        state.channel = '';
        return initChannel();
      });
    }
    var errs = [];
    return quickHttpProbe().then(function (r) {
      state.transport = r.transport;
      recordOk(r.transport, r);
      renderConn();
      return 'http';
    }, function (err) {
      errs.push('http：' + errName(err) + ' ' + errMsg(err));
      return fileBridgePing(2200).then(function (r) {
        state.transport = 'file';
        recordOk('file', { host: state.host || '127.0.0.1', port: r.port, version: r.version, totalMs: r.ms });
        renderConn();
        return 'file';
      }, function (fileErr) {
        errs.push('file：' + errName(fileErr) + ' ' + errMsg(fileErr));
        var e = new BridgeError('desktop_off', 'http 与文件桥都连不上：' + errs.join(' / '));
        e.attempts = state.attempts.slice(-6);
        recordFail('desktop_off', 'http 与文件桥都连不上（设置 → 高级信息里可复制诊断）');
        renderConn();
        throw e;
      });
    });
  }

  function pingBridge() {
    return initChannel().then(function (channel) {
      return {
        ok: true,
        version: state.bridgeVersion || '',
        host: state.host,
        port: state.port,
        transport: channel === 'file' ? 'file' : state.transport,
        channel: channel
      };
    });
  }

  /* 状态轮询：只更新状态行文本/圆点，不碰任何布局与列表。
     0.1.7：按通道模式轮询——「仅文件」不再先撞一遍本地 http，「仅 HTTP」不再降级。 */
  function pollConn() {
    if (state.pollingConn) return;
    hudCount('poll');
    state.pollCount = (state.pollCount || 0) + 1;
    state.pollingConn = true;
    var p;
    var mode = state.channelMode || 'auto';
    if (useMock) {
      recordOk('file', { host: '127.0.0.1', port: 17321, version: 'mock', totalMs: 0 });
      p = Promise.resolve();
    } else if (mode === 'file' || state.channel === 'file') {
      p = fileBridgePing(1500).then(function (r) {
        recordOk('file', { host: state.host, port: r.port, version: r.version, totalMs: r.ms });
      }, function (err) {
        recordFail('file_unavailable', '文件桥 ping 未通过：' + errName(err) + ' ' + errMsg(err));
      });
    } else if (mode === 'http') {
      p = quickHttpProbe().then(function (r) {
        state.transport = r.transport;
        recordOk(r.transport, r);
      }, function (err) {
        recordFail(err && err.kind ? err.kind : 'http_blocked', attemptSummary(err));
      });
    } else {
      p = quickHttpProbe().then(function (r) {
        state.transport = r.transport;
        recordOk(r.transport, r);
      }, function (err) {
        return fileBridgePing(1500).then(function (r) {
          state.transport = 'file';
          recordOk('file', { host: state.host, port: r.port, version: r.version, totalMs: r.ms });
        }, function (fileErr) {
          recordFail(err && err.kind ? err.kind : 'desktop_off', attemptSummary(err) + ' / file:' + errName(fileErr));
        });
      });
    }
    p.then(function () {
      state.pollingConn = false;
      renderConn();
    }, function () {
      state.pollingConn = false;
      renderConn();
    });
  }

  /* ---------- 视图区间（0.1.6：选中态 / 标题计数 / 列表三处的唯一真源） ----------
     近 7 天 = [今天-6, 今天]，含今天；按订单的**拍摄日期** scheduledDate 过滤（不是创建时间）。 */
  function shiftDate(str, days) {
    var base = isValidDate(str) ? new Date(str + 'T00:00:00') : new Date();
    base.setDate(base.getDate() + days);
    return [base.getFullYear(), pad2(base.getMonth() + 1), pad2(base.getDate())].join('-');
  }

  function viewRange(view, date) {
    var today = todayStr();
    if (view === 'recent7') return { from: shiftDate(today, -6), to: today };
    if (view === 'today') return { from: today, to: today };
    if (view === 'date') return { from: date, to: date };
    return null;
  }

  function orderShootDate(o) {
    return o && o.scheduledDate ? String(o.scheduledDate).slice(0, 10) : '';
  }

  function filterOrdersForView(orders, view, date) {
    var range = viewRange(view, date);
    if (!range) return (orders || []).slice();
    var out = [];
    for (var i = 0; i < orders.length; i++) {
      var d = orderShootDate(orders[i]);
      if (!d) continue;
      if (d >= range.from && d <= range.to) out.push(orders[i]);
    }
    return out;
  }

  function fetchOrders() {
    var view = state.view;
    var date = state.date;
    state.viewRange = viewRange(view, date);
    /* 0.1.6：除「日期」直接用 date 参数外，其余视图统一向桥要全量再本地按拍摄日期过滤，
       避免桥的 recent7 语义与面板区间不一致（之前「选了近 7 天但列表仍像今天」的根源）。 */
    var q;
    if (view === 'date') {
      q = 'date=' + encodeURIComponent(date);
    } else {
      q = 'filter=all&limit=40';
    }
    var finish = function (orders) {
      return filterOrdersForView(orders || [], view, date);
    };
    if (state.view === 'date') {
      q = 'date=' + encodeURIComponent(state.date);
    } else {
      q = 'filter=' + encodeURIComponent(state.view === 'recent7' ? 'recent7' : state.view) + '&limit=40';
    }
    if (useMock) {
      state.ordersUnchanged = false;
      return delay(150).then(function () {
        return finish(mockOrderList(view, date));
      });
    }
    return bridgeGet('/plugin/orders?' + q + '&format=lines', 8000).then(function (res) {
      if (!res.ok) throw new BridgeError(classifyStatus(res.status), 'orders ' + res.status);
      var text = String(res.text || '').replace(/^﻿/, '').trim();
      /* 与上次响应逐字节比较：完全相同就连解析后的 DOM 更新都省掉 */
      state.ordersUnchanged = text === state.lastOrdersText;
      state.lastOrdersText = text;
      if (text.charAt(0) === '{') return finish(normalizeOrderListJson(JSON.parse(text)));
      var parsed = parseLines(text);
      if (!parsed) throw new BridgeError('bad_response', '订单列表行协议无法解析');
      return finish(parsed.orders);
    });
  }

  /* ---------- 行协议解析（TAB 分隔） ---------- */
  function parseLines(text) {
    var raw = String(text || '').split(/\r?\n/);
    var lines = [];
    raw.forEach(function (l) {
      if (l) lines.push(l);
    });
    if (!lines.length) return null;
    var head = lines[0].split('\t');
    if (head[0] !== 'qtna-lines') return null;
    var out = { version: head[1] || '1', orders: [] };
    var cur = null;
    lines.forEach(function (line) {
      var p = line.split('\t');
      var tag = p[0];
      if (tag === 'order') {
        cur = {
          id: nz(p[1]),
          orderNo: nz(p[2]),
          customer: nz(p[3]),
          status: '',
          statusLabel: nz(p[4]),
          packageName: nz(p[5]),
          scheduledDate: nz(p[6]),
          slotRange: nz(p[7]),
          photographer: nz(p[8]),
          files: [],
          picked: [],
          messages: [],
          hasDetail: false
        };
        out.orders.push(cur);
      } else if (tag === 'msg' && cur) {
        cur.messages.push({
          createdAt: nz(p[1]),
          stage: nz(p[2]),
          sender: nz(p[3]) || 'studio',
          body: p.slice(4).join('\t')
        });
      } else if (tag === 'file' && cur) {
        cur.files.push({ fsName: nz(p[1]), kind: nz(p[2]), url: nz(p[3]) });
      } else if (tag === 'pick' && cur) {
        if (nz(p[1])) cur.picked.push(nz(p[1]));
      }
    });
    return out;
  }

  /* ---------- JSON 归一化 ---------- */
  function normalizeFiles(files) {
    if (!files || typeof files.length !== 'number') return [];
    var out = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f) continue;
      if (typeof f === 'string') out.push({ fsName: f, kind: '', url: '' });
      else out.push({ fsName: nz(f.fsName || f.name), kind: nz(f.kind), url: nz(f.url) });
    }
    return out;
  }

  /* ---------- 拍摄计划：order_files kind='plan' + order_plans.note ---------- */
  function normalizePlanFiles(d) {
    var out = [];
    var seen = {};
    var raw = d && d.planFiles;
    var i;
    if (raw && typeof raw.length === 'number') {
      for (i = 0; i < raw.length; i++) {
        var f = raw[i];
        if (!f) continue;
        var url = typeof f === 'string' ? f : nz(f.url);
        var name = typeof f === 'string' ? '' : nz(f.name || f.fsName);
        if (!url || seen[url]) continue;
        seen[url] = true;
        out.push({ name: name || url.split('/').pop() || '计划图', url: url });
        if (out.length >= PLAN_LIMIT) break;
      }
    }
    if (!out.length) {
      /* 兜底：桌面端/服务端还是旧版时，详情 files 里已经带 kind='plan' 的图片 */
      var files = d && d.files;
      if (files && typeof files.length === 'number') {
        for (i = 0; i < files.length; i++) {
          var ff = files[i];
          if (!ff || nz(ff.kind) !== 'plan') continue;
          var u = nz(ff.url);
          if (!u || seen[u]) continue;
          seen[u] = true;
          out.push({ name: nz(ff.fsName || ff.name) || '计划图', url: u });
          if (out.length >= PLAN_LIMIT) break;
        }
      }
    }
    return out;
  }

  function normalizePlanNote(d) {
    if (!d) return '';
    var note = nz(d.planNote);
    if (note) return note;
    if (d.plan && typeof d.plan === 'object') return nz(d.plan.note);
    return '';
  }

  function normalizePicked(obj) {    var picked = null;
    if (obj && obj.selections && obj.selections.picked && typeof obj.selections.picked.length === 'number') {
      picked = obj.selections.picked;
    } else if (obj && obj.picked && typeof obj.picked.length === 'number') {
      picked = obj.picked;
    }
    if (!picked) return [];
    var out = [];
    for (var i = 0; i < picked.length; i++) {
      if (picked[i] != null && picked[i] !== '') out.push(String(picked[i]));
    }
    return out;
  }

  function normalizeMessages(messages) {
    if (!messages || typeof messages.length !== 'number') return [];
    var out = [];
    for (var i = 0; i < messages.length; i++) {
      var m = messages[i];
      if (!m) continue;
      out.push({
        createdAt: nz(m.createdAt || m.created_at || m.createdAtText),
        stage: nz(m.stage),
        sender: nz(m.sender) || 'studio',
        body: nz(m.body || m.content || m.text)
      });
    }
    return out;
  }

  function normOrderJson(o) {
    var customer = '';
    if (o.customer && typeof o.customer === 'object') {
      customer = nz(o.customer.contactName || o.customer.name);
    } else {
      customer = nz(o.customer || o.contactName || o.customerName);
    }
    var slot = nz(o.slotRange);
    if (!slot && (o.slotStart || o.slotEnd)) {
      slot = nz(o.slotStart) + '-' + nz(o.slotEnd);
    }
    var status = nz(o.status);
    var hasDetail = !!(o.files || o.messages || o.selections);
    return {
      id: nz(o.id),
      orderNo: nz(o.orderNo || o.order_no),
      customer: customer,
      status: status,
      statusLabel: nz(o.statusText || o.statusLabel) || STATUS_ZH[status] || '',
      packageName: nz(o.packageName || o.package_name),
      scheduledDate: nz(o.scheduledDate || o.scheduled_date),
      slotRange: slot,
      slotStart: nz(o.slotStart),
      photographer: nz(o.photographer),
      files: normalizeFiles(o.files),
      picked: normalizePicked(o),
      messages: normalizeMessages(o.messages),
      hasDetail: hasDetail
    };
  }

  function normalizeOrderListJson(json) {
    var data = json && (json.data || json.orders || json);
    if (!data || typeof data.length !== 'number') throw new BridgeError('bad_response', '订单 JSON 结构不认识');
    var out = [];
    for (var i = 0; i < data.length; i++) {
      if (data[i]) out.push(normOrderJson(data[i]));
    }
    return out;
  }

  function normDetailJson(payload) {
    var d = payload && payload.data ? payload.data : payload;
    if (!d || !d.order) return null;
    var base = normOrderJson(d.order);
    base.id = base.id || nz(d.order.id);
    base.files = normalizeFiles(d.files);
    base.planFiles = normalizePlanFiles(d);
    base.planNote = normalizePlanNote(d);
    base.picked = normalizePicked(d);
    base.messages = normalizeMessages(d.messages);
    base.hasDetail = true;
    return base;
  }

  /* ================= 订单详情 ================= */

  function fetchDetail(id) {
    if (useMock) {
      return delay(90).then(function () {
        return mockDetail(id);
      });
    }
    return bridgeGet('/plugin/orders/' + encodeURIComponent(id), 6000).then(function (res) {
      if (!res.ok) throw new BridgeError(classifyStatus(res.status), 'detail ' + res.status);
      var text = String(res.text || '').replace(/^\uFEFF/, '').trim();
      var detail = null;
      if (text.charAt(0) === '{') {
        detail = normDetailJson(JSON.parse(text));
      } else {
        var parsed = parseLines(text);
        if (parsed && parsed.orders.length) {
          detail = parsed.orders[0];
          detail.hasDetail = true;
        }
      }
      if (!detail || !detail.id) throw new BridgeError('bad_response', '订单详情无法解析');
      return detail;
    });
  }

  function mergeDetailIntoList(detail) {
    var o = findOrder(detail.id);
    if (!o) return;
    if (detail.statusLabel) o.statusLabel = detail.statusLabel;
    if (detail.status) o.status = detail.status;
    if (detail.packageName) o.packageName = detail.packageName;
    if (detail.scheduledDate) o.scheduledDate = detail.scheduledDate;
    if (detail.slotRange) o.slotRange = detail.slotRange;
    if (detail.photographer) o.photographer = detail.photographer;
    o.hasDetail = true;
  }

  function ensureDetail(id) {
    if (!id) return Promise.resolve(null);
    if (state.detailCache[id]) return Promise.resolve(state.detailCache[id]);
    if (state.detailLoading[id]) return state.detailLoading[id];
    var p = fetchDetail(id).then(function (d) {
      state.detailCache[id] = d;
      delete state.detailError[id];
      mergeDetailIntoList(d);
      return d;
    }, function (err) {
      state.detailError[id] = (err && err.message) || '读取失败';
      throw err;
    });
    state.detailLoading[id] = p;
    var clear = function () {
      delete state.detailLoading[id];
    };
    p.then(clear, clear);
    return p;
  }

  function findOrder(id) {
    for (var i = 0; i < state.orders.length; i++) {
      if (state.orders[i].id === id) return state.orders[i];
    }
    return null;
  }

  /* ================= 当前文档 ================= */

  function readActiveDocument() {
    if (useMock) {
      return { name: 'DSC_4821.JPG', width: 6000, height: 4000, resolution: 300, saved: true };
    }
    try {
      var hostApp = null;
      if (typeof app !== 'undefined' && app) {
        hostApp = app;
      } else if (typeof require === 'function') {
        hostApp = require('photoshop').app;
      }
      if (!hostApp || !hostApp.activeDocument) return null;
      var d = hostApp.activeDocument;
      return {
        name: d.name || '',
        width: num(d.width),
        height: num(d.height),
        resolution: num(d.resolution),
        saved: !!d.saved
      };
    } catch (e) {
      return null;
    }
  }

  function pollDocument() {
    hudCount('poll');
    state.pollCount = (state.pollCount || 0) + 1;
    var doc = readActiveDocument();
    var key = doc && doc.name
      ? doc.name + '|' + doc.width + '|' + doc.height + '|' + doc.resolution + '|' + (doc.saved ? '1' : '0')
      : '';
    var changed = key !== state.docKey;
    if (!changed) return;
    state.doc = doc;
    state.docKey = key;
    state.docMatchOrder = null;
    state.docMatchDone = false;
    state.autoSelected = false;
    /* 文档切换/保存后缩略图重做（同一文档不重复生成） */
    state.thumbUrl = '';
    state.thumbError = '';
    state.thumbKey = '';
    renderDoc();
    applyLayout('doc');
    scheduleThumbnail();
    if (doc && doc.name) {
      applyDocMatch();
      if (!state.docMatchOrder) warmDetails();
    } else {
      applyDocMatch();
    }
    /* 真机问题（2026-12-06）：切文档后状态也要立刻跟上，不靠等 10s 轮询 */
    pollOrders();
  }

  function findDocMatch() {
    var doc = state.doc;
    if (!doc || !doc.name) return null;
    var target = normalizeFileName(doc.name);
    if (!target) return null;
    for (var i = 0; i < state.orders.length; i++) {
      var o = state.orders[i];
      var detail = state.detailCache[o.id];
      if (!detail) continue;
      var j;
      for (j = 0; j < detail.files.length; j++) {
        if (normalizeFileName(detail.files[j].fsName) === target) return o;
      }
      for (j = 0; j < detail.picked.length; j++) {
        if (normalizeFileName(detail.picked[j]) === target) return o;
      }
    }
    return null;
  }

  function applyDocMatch() {
    var match = findDocMatch();
    state.docMatchOrder = match;
    if (match) {
      state.docMatchDone = true;
      if (!state.selectedId || state.autoSelected) {
        state.selectedId = match.id;
        state.autoSelected = true;
        ensureDetail(match.id).then(function () {
          renderOrders();
          renderNeeds();
        }, function () {
          renderOrders();
          renderNeeds();
        });
      }
    }
    renderDoc();
    renderNeeds();
  }

  /* ================= 需求预热（文档匹配与聚合需求都要 files/messages） ================= */

  function warmDetails() {
    if (state.warmRunning) return Promise.resolve();
    if (!state.orders.length) {
      state.warmDone = true;
      return Promise.resolve();
    }
    var ids = [];
    var i;
    for (i = 0; i < state.orders.length && ids.length < WARM_LIMIT; i++) {
      var oid = state.orders[i].id;
      if (oid && !state.detailCache[oid]) ids.push(oid);
    }
    if (!ids.length) {
      state.warmDone = true;
      renderDoc();
      renderNeeds();
      renderOrders();
      return Promise.resolve();
    }
    state.warmRunning = true;
    state.warmDone = false;
    var queue = ids.slice();
    var active = 0;
    return new Promise(function (resolve) {
      function settle() {
        state.warmRunning = false;
        state.warmDone = true;
        applyDocMatch();
        state.docMatchDone = true;
        renderDoc();
        renderOrders();
        renderNeeds();
        resolve();
      }
      function next() {
        if (!queue.length) {
          if (active === 0) settle();
          return;
        }
        var id = queue.shift();
        active++;
        ensureDetail(id).then(function () {
          active--;
          applyDocMatch();
          renderOrders();
          renderNeeds();
          next();
        }, function () {
          active--;
          next();
        });
      }
      for (var k = 0; k < 3; k++) next();
    });
  }

  /* ================= 0.1.4：节点级 diff 渲染（禁止整块字符串拼 HTML） ================= */

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = String(text);
    return el;
  }

  function attach(el, attrs) {
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, String(attrs[k]));
        }
      }
    }
    return el;
  }

  function textSig(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      out.push(p == null ? '' : String(p));
    }
    return out.join('\u0001');
  }

  /* 只在签名变化时重建子节点；未变化连 DOM 都不碰（防抽动的核心） */
  function patchChildren(box, sig, nodes) {
    if (!box) return false;
    if (box.__qtnaSig === sig) return false;
    box.__qtnaSig = sig;
    while (box.firstChild) box.removeChild(box.firstChild);
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i]) box.appendChild(nodes[i]);
    }
    return true;
  }

  /* ================= 抖不抖 HUD（0.1.5，开发用；诊断浮层里的开关打开） ================= */

  var hudEvents = { layout: [], dom: [], poll: [] };

  function hudCount(kind) {
    var arr = hudEvents[kind] || (hudEvents[kind] = []);
    arr.push(Date.now());
    if (arr.length > 400) arr.splice(0, arr.length - 400);
  }

  function hudWindow(kind, ms) {
    var arr = hudEvents[kind] || [];
    var from = Date.now() - ms;
    var n = 0;
    for (var hw = arr.length - 1; hw >= 0; hw--) {
      if (arr[hw] >= from) n++;
      else break;
    }
    return n;
  }

  function hudText() {
    return 'layoutRuns ' + (state.layoutRuns || 0) + '（10s ' + hudWindow('layout', 10000) + '）' +
      '\ndomMut ' + (state.domMut || 0) + '（10s ' + hudWindow('dom', 10000) + '）' +
      '\npoll ' + (state.pollCount || 0) + '（10s ' + hudWindow('poll', 10000) + '）' +
      '\nreason ' + (state.layoutLastReason || '-');
  }

  function renderHud() {
    var el = $('hud');
    if (!el) return;
    if (!state.hudOn) {
      hide(el);
      return;
    }
    var txt = hudText();
    if (el.textContent !== txt) el.textContent = txt;
    show(el);
  }

  function toggleHud() {
    state.hudOn = !state.hudOn;
    var btn = $('hudBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', state.hudOn ? 'true' : 'false');
      var label = state.hudOn ? 'HUD 已开' : '抖不抖 HUD';
      if (btn.textContent !== label) btn.textContent = label;
    }
    renderHud();
  }

  function startHudObservers() {
    if (typeof MutationObserver === 'undefined') return;
    var appEl = $('app');
    if (!appEl) return;
    try {
      var mo = new MutationObserver(function (list) {
        state.domMut = (state.domMut || 0) + list.length;
        hudCount('dom');
      });
      mo.observe(appEl, { childList: true, subtree: true, attributes: true, characterData: true });
    } catch (e) {}
    setInterval(function () {
      if (state.hudOn) renderHud();
    }, 1000);
  }

  function hudSnapshot() {
    return {
      layoutRuns: state.layoutRuns || 0,
      domMut: state.domMut || 0,
      poll: state.pollCount || 0,
      layout10s: hudWindow('layout', 10000),
      domMut10s: hudWindow('dom', 10000),
      poll10s: hudWindow('poll', 10000),
      layoutSkips: state.layoutSkips || 0,
      layoutCacheHits: state.layoutCacheHits || 0,
      lastReason: state.layoutLastReason || '',
      hudOn: !!state.hudOn,
      at: Date.now()
    };
  }

  /* ================= 渲染：连接状态 ================= */

  function renderConn() {
    /* 只读 lastAttempt：没有「最近一次成功响应」就绝不显示已连接（真机误报修复） */
    var fresh = state.lastAttempt && state.lastAttempt.ok && Date.now() - state.lastAttempt.at <= CONN_TTL_MS;
    var dotCls = 'dot dot-idle';
    var text = '正在连接桌面端…';
    var title = '';
    if (fresh) {
      dotCls = 'dot dot-ok';
      var chLabel = state.channel === 'file' ? 'file' : 'http';
      text = '已连接 ' + (state.lastAttempt.host || state.host || '127.0.0.1') + ':' +
        (state.lastAttempt.port || state.port || 17321) + ' · ' + chLabel;
      /* 标题里不放秒数：放秒数会随每次轮询变化，等价于每秒改 DOM */
      title = '最近一次成功响应在 10 秒内';
    } else if (state.lastAttempt && !state.lastAttempt.ok) {
      dotCls = state.lastAttempt.kind === 'not_logged_in' ? 'dot dot-warn' : 'dot dot-danger';
      text = '未连上：' + connReasonText(state.lastAttempt.kind);
      title = '连接问题：' + connReasonText(state.lastAttempt.kind);
    } else if (state.lastAttempt && state.lastAttempt.ok) {
      dotCls = 'dot dot-warn';
      text = '未连上：上次成功响应已超过 10 秒';
      title = text;
    }
    var sig = textSig([dotCls, text, title]);
    if (state.connSig === sig) return;
    state.connSig = sig;
    var cd = $('connDot');
    var sd = $('statusDot');
    if (cd) cd.setAttribute('class', dotCls + ' conn');
    if (sd) sd.setAttribute('class', dotCls);
    var st = $('statusText');
    if (st) {
      if (st.textContent !== text) st.textContent = text;
      try {
        st.title = title;
      } catch (e) {}
    }
  }

  /* ================= 渲染：当前文档卡 ================= */

  function renderThumb() {
    var box = $('docThumb');
    var img = $('thumbImg');
    var note = $('thumbNote');
    if (!box || !img || !note) return;
    var showImg = !!state.thumbUrl;
    img.style.display = showImg ? 'block' : 'none';
    if (!img.__qtnaOnload) {
      img.__qtnaOnload = true;
      img.addEventListener('load', function () {
        applyLayout('thumb:load');
      });
    }
    if (showImg) {
      if (img.getAttribute('src') !== state.thumbUrl) img.setAttribute('src', state.thumbUrl);
      if (note.style.display !== 'none') note.style.display = 'none';
      if (note.textContent !== '') note.textContent = '';
    } else {
      if (note.style.display !== 'block') note.style.display = 'block';
      var txt = state.thumbError ? '缩略图生成失败：' + state.thumbError : '缩略图生成中…';
      if (note.textContent !== txt) note.textContent = txt;
    }
  }

  function matchMainNode(order) {
    var wrap = h('div', 'matchmain');
    wrap.appendChild(h('span', 'dot dot-ok'));
    wrap.appendChild(h('span', 'matchtext', (order.customer || '未填客户') + ' · ' + (order.packageName || '未填套系')));
    wrap.appendChild(attach(h('button', 'btn btn-ghost btn-sm matchcopy', '复制单号'), {
      type: 'button',
      'data-copy': order.orderNo || '',
      title: '复制单号 ' + (order.orderNo || '')
    }));
    return wrap;
  }

  function renderDoc() {
    var nameEl = $('docName');
    var dimEl = $('docDim');
    var metaEl = $('docMeta');
    var matchEl = $('docMatch');
    if (!nameEl || !dimEl || !metaEl || !matchEl) return;
    var doc = state.doc;

    if (!doc || !doc.name) {
      if (nameEl.getAttribute('class') !== 'docname is-empty') nameEl.setAttribute('class', 'docname is-empty');
      if (nameEl.textContent !== '未打开文档') nameEl.textContent = '未打开文档';
      if (dimEl.textContent !== '在 Photoshop 里打开要修的图，这里会自动显示它属于哪一单。') {
        dimEl.textContent = '在 Photoshop 里打开要修的图，这里会自动显示它属于哪一单。';
      }
      if (metaEl.textContent !== '无活动文档') metaEl.textContent = '无活动文档';
      hide(matchEl);
      state.matchOn = false;
      state.thumbUrl = '';
      state.thumbError = '';
      state.thumbKey = '';
      renderThumb();
      applyLayout('doc:render');
      return;
    }

    if (nameEl.getAttribute('class') !== 'docname') nameEl.setAttribute('class', 'docname');
    if (nameEl.textContent !== doc.name) nameEl.textContent = doc.name;
    var w = num(doc.width);
    var hh = num(doc.height);
    var res = num(doc.resolution);
    var dim = [];
    if (w && hh) dim.push(Math.round(w) + ' × ' + Math.round(hh) + ' px');
    if (res) dim.push(Math.round(res) + ' ppi');
    var dimText = dim.length ? dim.join(' · ') : '尺寸信息不可用';
    if (dimEl.textContent !== dimText) dimEl.textContent = dimText;

    var match = state.docMatchOrder;
    show(matchEl);
    if (match) {
      if (metaEl.textContent !== '已匹配') metaEl.textContent = '已匹配';
      var sub = fmtOrderTime(match) + ' · ' + (match.statusLabel || '状态未知') + ' · ' + (match.orderNo || '');
      patchChildren(matchEl, textSig([match.id, match.customer, match.packageName, match.orderNo, sub]), [
        matchMainNode(match),
        h('div', 'matchsub', sub)
      ]);
    } else {
      var metaText = state.docMatchDone ? '未匹配' : '匹配中';
      if (metaEl.textContent !== metaText) metaEl.textContent = metaText;
      var hint = state.docMatchDone
        ? '没匹配到订单：这张图的文件名和今天这些订单的交付文件都不一致。'
        : '正在用文件名比对订单里的交付文件…';
      var hintNode = h('div', 'matchhint', hint);
      patchChildren(matchEl, textSig(['hint', hint]), [hintNode]);
    }
    state.matchOn = true;
    renderThumb();
    applyLayout('doc:render');
  }

  /* ================= 渲染：客户需求卡 ================= */

  function collectNeeds() {
    var selected = state.selectedId ? findOrder(state.selectedId) : null;
    if (selected) {
      var detail = state.detailCache[selected.id];
      var messages = detail ? detail.messages.slice(-NEEDS_LIMIT) : [];
      return {
        mode: 'order',
        order: selected,
        loading: !detail && !!state.detailLoading[selected.id],
        error: state.detailError[selected.id] || '',
        messages: messages,
        total: detail ? detail.messages.length : 0
      };
    }
    var items = [];
    var missing = 0;
    state.orders.forEach(function (o) {
      var d = state.detailCache[o.id];
      if (!d) {
        missing++;
        return;
      }
      d.messages.forEach(function (m) {
        items.push({ m: m, order: o });
      });
    });
    items.sort(function (a, b) {
      return timeValue(a.m.createdAt) - timeValue(b.m.createdAt);
    });
    return {
      mode: 'all',
      items: items.slice(-NEEDS_LIMIT),
      total: items.length,
      missing: missing,
      pending: !state.warmDone && (!state.orders.length || missing > 0)
    };
  }

  function messageNode(m, order) {
    var isCustomer = m.sender === 'customer';
    var node = h('div', isCustomer ? 'msg msg-customer' : 'msg msg-studio');
    var head = h('div', 'msghead');
    var who = isCustomer ? (order && order.customer ? '客户 · ' + order.customer : '客户') : '工作室';
    head.appendChild(h('span', 'msgsender', who));
    head.appendChild(h('span', 'msgtime', fmtTime(m.createdAt)));
    node.appendChild(head);
    node.appendChild(h('div', 'msgbody', m.body));
    return node;
  }

  function emptyBlockNode(title, desc) {
    var node = h('div', 'pending');
    node.appendChild(h('div', 'emptytitle', title));
    node.appendChild(h('div', 'emptydesc', desc));
    return node;
  }

  function needsErrorNode(text) {
    return emptyBlockNode('客户需求读不出来', text + ' 点右上角刷新再试。');
  }

  function loadingNode(text) {
    return h('div', 'loading', text);
  }

  function scrollToLatestBox(box) {
    if (!box) return;
    box.scrollTop = box.scrollHeight;
    var kids = box.querySelectorAll('.msg');
    if (!kids || !kids.length) return;
    var boxRect = box.getBoundingClientRect();
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      if (r.bottom > boxRect.top) {
        box.scrollTop = box.scrollTop - (boxRect.top - r.top);
        return;
      }
    }
  }

  function renderNeedsList() {
    var box = $('needsList');
    var metaEl = $('needsMeta');
    if (!box || !metaEl) return;
    var data = collectNeeds();
    state.needsCount = data.mode === 'order'
      ? (data.messages ? data.messages.length : 0)
      : (data.items ? data.items.length : 0);
    var nodes = [];
    var sig = [data.mode];

    if (data.mode === 'order') {
      var o = data.order;
      var splitColW = Math.floor(((window.innerWidth || 320) - 24 - 8) * 0.58);
      var meta = (o.customer && splitColW >= 172) ? (data.total + ' 条 · ' + o.customer) : data.total + ' 条';
      if (metaEl.textContent !== meta) metaEl.textContent = meta;
      sig.push(o.id, data.total, data.error || '', data.loading ? '1' : '0');
      if (data.error) {
        nodes.push(needsErrorNode(data.error));
      } else if (data.loading) {
        nodes.push(loadingNode('正在读取这一单的客户需求…'));
      } else if (!data.messages.length) {
        nodes.push(emptyBlockNode('客户还没留言', '客户下单时写的备注、选片意见都会出现在这里。'));
      } else {
        for (var i = 0; i < data.messages.length; i++) {
          var m = data.messages[i];
          sig.push(m.createdAt, m.body);
          nodes.push(messageNode(m, o));
        }
      }
      var changed = patchChildren(box, textSig(sig), nodes);
      if (changed && data.messages && data.messages.length) scrollToLatestBox(box);
      return;
    }

    if (data.items.length) {
      var meta2 = '最近 ' + data.items.length + ' 条';
      if (metaEl.textContent !== meta2) metaEl.textContent = meta2;
      sig.push(data.items.length);
      for (var k = 0; k < data.items.length; k++) {
        var it = data.items[k];
        sig.push(it.m.createdAt, it.m.body);
        nodes.push(messageNode(it.m, it.order));
      }
      var changed2 = patchChildren(box, textSig(sig), nodes);
      if (changed2) scrollToLatestBox(box);
      return;
    }

    if (metaEl.textContent !== '—') metaEl.textContent = '—';
    sig.push(state.loading ? 'l' : '', data.pending ? 'p' : '', state.error ? 'e' : '', state.orders.length ? 'o' : 'n');
    if (state.loading || data.pending) {
      nodes.push(loadingNode('正在读取客户需求…'));
    } else if (state.error) {
      nodes.push(emptyBlockNode('客户需求暂时读不到', '桌面端连上之后，客户的留言会自动出现在这里。'));
    } else if (!state.orders.length) {
      nodes.push(emptyBlockNode(emptyTitleForView(), emptyDescForView()));
    } else {
      nodes.push(emptyBlockNode('这些订单还没有客户留言', '客户在桌面端写的选片、修图意见会同步到这里；也可以点下面的订单看详情。'));
    }
    patchChildren(box, textSig(sig), nodes);
  }

  /* 需求卡和计划卡同源（都依赖选中订单 + 详情）：任何一次需求刷新都把计划卡与布局带上。
     签名没变时 renderPlan/applyLayout 会自动跳过，不会在轮询里抖动。 */
  function renderNeeds() {
    renderNeedsList();
    renderPlan();
    applyLayout('plan');
  }

  /* ================= 渲染：拍摄计划卡（0.1.8 右栏） ================= */

  function collectPlan() {
    var selected = state.selectedId ? findOrder(state.selectedId) : null;
    if (!selected) return { mode: 'none', files: [], note: '', loading: false, error: '' };
    var detail = state.detailCache[selected.id];
    return {
      mode: 'order',
      order: selected,
      files: detail && detail.planFiles ? detail.planFiles : [],
      note: detail && detail.planNote ? detail.planNote : '',
      loading: !detail && !!state.detailLoading[selected.id],
      error: state.detailError[selected.id] || ''
    };
  }

  function planTileNode(file, idx) {
    var tile = attach(h('button', 'plantile'), { type: 'button', 'data-plan-idx': String(idx) });
    var img = attach(h('img', 'planimg'), { alt: file.name || '计划图', src: file.url });
    tile.appendChild(img);
    tile.appendChild(h('span', 'planname', file.name || '计划图'));
    img.addEventListener('error', function () {
      tile.className = 'plantile is-broken';
    });
    return tile;
  }

  function renderPlan() {
    var box = $('planList');
    var noteEl = $('planNote');
    var metaEl = $('planMeta');
    if (!box || !metaEl || !noteEl) return;
    var data = collectPlan();
    state.planCount = data.files.length;
    var meta = '—';
    if (data.mode === 'order') meta = data.loading ? '读取中' : (data.files.length ? data.files.length + ' 张' : '—');
    if (metaEl.textContent !== meta) metaEl.textContent = meta;
    if (data.mode === 'order' && data.note) {
      if (noteEl.textContent !== data.note) noteEl.textContent = data.note;
      show(noteEl);
    } else {
      hide(noteEl);
    }
    var nodes = [];
    var sig = [data.mode];
    if (data.mode === 'order') {
      sig.push(data.order.id, data.note || '', data.files.length, data.error || '', data.loading ? '1' : '0');
      for (var i = 0; i < data.files.length; i++) {
        sig.push(data.files[i].url, data.files[i].name);
      }
      if (data.error) {
        nodes.push(emptyBlockNode('拍摄计划读不出来', data.error + ' 点右上角刷新再试。'));
      } else if (data.loading) {
        nodes.push(loadingNode('正在读取拍摄计划…'));
      } else if (!data.files.length) {
        nodes.push(emptyBlockNode('这单没有上传计划图，去桌面端补一张', '桌面端订单里上传「计划图」后会按两列排在这里，修图时对着看。'));
      } else {
        for (var k = 0; k < data.files.length; k += 2) {
          var row = h('div', 'planrow');
          row.appendChild(planTileNode(data.files[k], k));
          if (data.files[k + 1]) {
            row.appendChild(h('div', 'planrow-gap'));
            row.appendChild(planTileNode(data.files[k + 1], k + 1));
          } else {
            /* 单数张：补一个占位块，最后一张保持半列宽，不会被拉成通栏 */
            row.appendChild(h('div', 'planrow-pad'));
          }
          nodes.push(row);
        }
      }
    } else {
      sig.push(state.loading ? 'l' : '');
      nodes.push(emptyBlockNode('还没有选中订单', '点下面的订单，这里会显示当时做计划用的计划图和要点。'));
    }
    state.planSig = textSig(sig);
    patchChildren(box, state.planSig, nodes);
  }

  function planViewerFiles() {
    var data = collectPlan();
    return data.mode === 'order' && !data.loading ? data.files : [];
  }

  function renderPlanViewer() {
    var files = planViewerFiles();
    if (!files.length) {
      closePlanViewer();
      return;
    }
    if (state.planIndex >= files.length) state.planIndex = 0;
    if (state.planIndex < 0) state.planIndex = files.length - 1;
    var file = files[state.planIndex];
    var img = $('planViewerImg');
    var count = $('planViewerCount');
    var title = $('planViewerTitle');
    if (img && img.getAttribute('src') !== file.url) img.setAttribute('src', file.url);
    if (count) count.textContent = (state.planIndex + 1) + ' / ' + files.length;
    if (title) title.textContent = file.name || '拍摄计划图';
    var prev = $('planViewerPrev');
    var next = $('planViewerNext');
    if (prev) prev.setAttribute('aria-disabled', files.length <= 1 ? 'true' : 'false');
    if (next) next.setAttribute('aria-disabled', files.length <= 1 ? 'true' : 'false');
  }

  function openPlanViewer(idx) {
    var files = planViewerFiles();
    if (!files.length) return;
    state.planViewerOn = true;
    state.planIndex = Math.max(0, Math.min(files.length - 1, idx || 0));
    renderPlanViewer();
    var viewer = $('planViewer');
    if (viewer) {
      show(viewer);
      var closeBtn = $('planViewerClose');
      if (closeBtn && closeBtn.focus) closeBtn.focus();
    }
  }

  function closePlanViewer() {
    state.planViewerOn = false;
    hide($('planViewer'));
    var img = $('planViewerImg');
    if (img) img.setAttribute('src', '');
  }

  function stepPlan(delta) {
    var files = planViewerFiles();
    if (!files.length) return;
    state.planIndex = (state.planIndex + delta + files.length) % files.length;
    renderPlanViewer();
  }

  /* ================= 渲染：订单列表 ================= */

  function emptyTitleForView() {
    if (state.view === 'today') return '今天没有订单';
    if (state.view === 'recent7') return '近 7 天没有订单';
    if (state.view === 'date') return '这一天没有订单';
    return '一单都没有';
  }

  function emptyDescForView() {
    if (state.view === 'today') return '换个时间范围看看，或者等今天的新订单进来。';
    if (state.view === 'recent7') return '近 7 天（含今天）还没有安排拍摄的订单，可以切到「全部」看看。';
    if (state.view === 'date') return '确认日期是否写对，也可以切到「全部」看看。';
    return '在桌面端录入订单后，这里就会出现。';
  }

  function toneOfOrder(o) {
    var s = String(o.status || '') + ' ' + String(o.statusLabel || '');
    if (/cancel/.test(s) || /取消/.test(s)) return 'danger';
    if (/deliver/.test(s) || /已交付/.test(s) || /已拷贝/.test(s) || /拷贝完成/.test(s) || /完成/.test(s)) return 'ok';
    if (/待/.test(s) || /中/.test(s) || /已付/.test(s) || /copying|selecting|review|pending/.test(s)) return 'warn';
    return 'idle';
  }

  function badgeNode(o) {
    var badge = h('span', 'badge');
    badge.appendChild(h('span', 'dot dot-' + toneOfOrder(o)));
    badge.appendChild(document.createTextNode(o.statusLabel || '待确认'));
    return badge;
  }

  function detailNode(o) {
    var wrap = h('div', 'orderdetail');
    var detail = state.detailCache[o.id];
    if (!detail) {
      var pending = h('div', 'pending', state.detailError[o.id] ? ('文件读不出来：' + state.detailError[o.id]) : '正在读取文件…');
      wrap.appendChild(pending);
      return wrap;
    }
    var pickedMap = {};
    var i;
    for (i = 0; i < detail.picked.length; i++) {
      pickedMap[normalizeFileName(detail.picked[i])] = true;
    }
    var files = detail.files.slice();
    for (i = 0; i < detail.picked.length; i++) {
      var key = normalizeFileName(detail.picked[i]);
      var hit = false;
      for (var j = 0; j < files.length; j++) {
        if (normalizeFileName(files[j].fsName) === key) {
          hit = true;
          break;
        }
      }
      if (!hit) files.push({ fsName: detail.picked[i], kind: 'picked', url: '' });
    }
    wrap.appendChild(h('div', 'detailhead', '文件清单'));
    var ul = h('ul', 'filelist');
    if (!files.length) {
      var li0 = h('li', 'file');
      li0.appendChild(h('span', 'fname', '这一单还没有交付文件'));
      ul.appendChild(li0);
    } else {
      for (i = 0; i < files.length; i++) {
        var picked = !!pickedMap[normalizeFileName(files[i].fsName)];
        var li = h('li', picked ? 'file is-picked' : 'file');
        li.appendChild(h('span', 'fname', files[i].fsName));
        if (picked) li.appendChild(h('span', 'ftag', '已选'));
        ul.appendChild(li);
      }
    }
    wrap.appendChild(ul);
    return wrap;
  }

  function orderItemNode(o) {
    var active = state.selectedId === o.id;
    var item = attach(h('div', active ? 'orderitem is-active' : 'orderitem'), { 'data-id': o.id });
    var btn = attach(h('button', 'order'), {
      type: 'button',
      'data-act': 'toggle',
      'aria-expanded': active ? 'true' : 'false'
    });
    var top = h('div', 'ordertop');
    top.appendChild(h('span', 'ordertime', fmtOrderTime(o)));
    top.appendChild(h('span', 'ordercustomer', o.customer || '未填客户'));
    top.appendChild(badgeNode(o));
    btn.appendChild(top);
    var detail = state.detailCache[o.id];
    var metaText = detail ? '文件 ' + detail.files.length + ' · 已选 ' + detail.picked.length : '';
    var bottom = h('div', 'orderbottom');
    bottom.appendChild(h('span', 'orderpkg', o.packageName || '未填套系'));
    bottom.appendChild(h('span', 'ordermeta', metaText));
    btn.appendChild(bottom);
    item.appendChild(btn);
    if (active) item.appendChild(detailNode(o));
    return item;
  }

  function renderOrders() {
    var list = $('orderList');
    var metaEl = $('ordersMeta');
    if (!list || !metaEl) return;
    var nodes = [];
    var sig = [];

    if (state.error) {
      if (metaEl.textContent !== '—') metaEl.textContent = '—';
      sig.push('err', state.error.hint);
      var pending = h('div', 'pending');
      pending.appendChild(h('div', 'emptytitle', '读不到订单'));
      pending.appendChild(h('div', 'emptydesc', state.error.hint));
      pending.appendChild(attach(h('button', 'btn btn-sm', '重试'), { type: 'button', 'data-retry': '1' }));
      nodes.push(pending);
    } else if (state.loading && !state.orders.length) {
      if (metaEl.textContent !== '—') metaEl.textContent = '—';
      sig.push('loading');
      nodes.push(loadingNode('正在读取订单…'));
    } else if (!state.orders.length) {
      if (metaEl.textContent !== '0 单') metaEl.textContent = '0 单';
      sig.push('empty', emptyTitleForView());
      nodes.push(emptyBlockNode(emptyTitleForView(), emptyDescForView()));
    } else {
      var meta3 = state.orders.length + ' 单';
      if (metaEl.textContent !== meta3) metaEl.textContent = meta3;
      sig.push('orders', state.selectedId || '');
      for (var i = 0; i < state.orders.length; i++) {
        var o = state.orders[i];
        var d = state.detailCache[o.id];
        var detailSig = d
          ? d.files.map(function (f) { return f.fsName; }).join(',') + ':' + d.picked.join(',')
          : state.detailError[o.id] || '';
        sig.push(o.id, o.statusLabel, o.customer, o.packageName, fmtOrderTime(o), detailSig, state.selectedId === o.id ? 'A' : '');
        nodes.push(orderItemNode(o));
      }
    }
    patchChildren(list, textSig(sig), nodes);
  }

  /* ================= 渲染：提示条 / 全部 ================= */

  function renderNotice() {
    var el = $('notice');
    if (!el) return;
    var msg = state.notice || state.error;
    var text = '';
    var isError = false;
    if (msg) {
      isError = msg === state.error ? true : msg.kind === 'error';
      el.setAttribute('class', isError ? 'notice is-error' : 'notice');
      text = msg.text || '';
      /* 0.1.5：错误提示里不再拼 detail（detail 里可能带耗时/毫秒，会让文本每轮询变化）。
         耗时只出现在「设置 → 高级信息」浮层，且浮层不可见时不写 DOM。 */
      if (msg === state.error && msg.hint) text = msg.text + ' · ' + msg.hint;
    }
    var sig = msg ? textSig([text, isError ? 'err' : 'info']) : 'none';
    if (state.noticeSig === sig) return;
    var wasVisible = !el.hasAttribute('hidden');
    state.noticeSig = sig;
    if (!msg) {
      hide(el);
      if (wasVisible) applyLayout('notice:hide');
      return;
    }
    if (el.textContent !== text) el.textContent = text;
    show(el);
    if (!wasVisible) applyLayout('notice:show');
  }

  function renderAll() {
    renderConn();
    renderDoc();
    renderNeeds();
    renderPlan();
    renderOrders();
    renderNotice();
    renderSegments();
  }

  /* 把两张滚动卡的高度按整数像素分配（避免 1.25/1.5 缩放下半像素边缘发虚）。
     0.1.5：加签名守卫 + 触发原因，数据刷新路径不再调用；同一尺寸/内容只算一次。 */
  function applyLayout(reason) {
    reason = reason || 'manual';
    var mainEl = $('main');
    if (!mainEl) return;
    var docEl = $('docCard');
    var layoutDocSig = state.doc
      ? [state.doc.name, state.doc.width, state.doc.height, state.doc.resolution, state.doc.saved ? 1 : 0].join('|')
      : 'none';
    var layoutOrderSig = [];
    var stateOrders = state.orders || [];
    for (var lo = 0; lo < stateOrders.length; lo++) {
      var loo = stateOrders[lo] || {};
      layoutOrderSig.push([loo.id, loo.statusLabel, (loo.files && loo.files.length) || 0, (loo.picked && loo.picked.length) || 0].join(':'));
    }
    var layoutSig = [
      window.innerWidth || 0,
      window.innerHeight || 0,
      layoutDocSig,
      stateOrders.length,
      layoutOrderSig.join(','),
      state.needsCount || 0,
      state.planSig || '',
      state.view,
      state.date || '',
      state.selectedId || '',
      state.matchOn ? 1 : 0,
      Math.ceil((docEl ? docEl.getBoundingClientRect().height : 0))
    ].join('#');
    state.layoutReason = reason;
    if (state.layoutSig === layoutSig) {
      state.layoutSkips = (state.layoutSkips || 0) + 1;
      state.layoutLastReason = reason + ':skip';
      return;
    }
    state.layoutSig = layoutSig;
    state.layoutRuns = (state.layoutRuns || 0) + 1;
    hudCount('layout');
    state.layoutReasons = state.layoutReasons || [];
    state.layoutReasons.push(reason);
    if (state.layoutReasons.length > 20) state.layoutReasons.shift();
    state.layoutLastReason = reason;
    var mainEl = $('main');
    if (!mainEl) return;
    var cs = null;
    try {
      cs = getComputedStyle(mainEl);
    } catch (e) {}
    var padT = cs ? parseFloat(cs.paddingTop) || 0 : 8;
    var padB = cs ? parseFloat(cs.paddingBottom) || 0 : 8;
    var contentH = mainEl.clientHeight - padT - padB;
    if (!(contentH > 0)) return;
    var docEl = $('docCard');
    var needsEl = $('needsCard');
    var planEl = $('planCard');
    var splitEl = $('splitRow');
    var ordersEl = $('ordersCard');
    if (!docEl || !needsEl || !planEl || !splitEl || !ordersEl) return;
    docEl.style.height = '';
    needsEl.style.height = '';
    planEl.style.height = '';
    splitEl.style.height = '';
    ordersEl.style.height = '';
    var gap = 8;
    try {
      var mt = parseFloat(getComputedStyle(needsEl).marginTop);
      if (mt >= 0) gap = mt;
    } catch (e) {}
    /* 0.1.2：不再用 @media（UXP 各版本媒体查询支持不一），改为 JS 按可用高度切紧凑态。
       400px 高的最小面板下，隐藏文档尺寸/匹配副行，避免卡片被挤爆。
       0.1.8：窗口窄于 300px 时左右分屏退化为上下两段（同一条 JS 判定，不依赖媒体查询）。 */
    var compact = contentH <= 520;
    var tight = contentH <= 340;
    var narrow = (window.innerWidth || 0) < PLAN_STACK_BELOW;
    var dimEl = document.querySelector('.docdim');
    var subEl = document.querySelector('.matchsub');
    var hintEl = document.querySelector('.matchhint');
    var matchEl = $('docMatch');
    if (dimEl) dimEl.style.display = compact ? 'none' : '';
    if (subEl) subEl.style.display = compact ? 'none' : '';
    if (hintEl) hintEl.style.display = compact ? 'none' : '';
    /* 极矮面板（240/300×400 档）再收起匹配明细，只保留文件名；
       匹配结论仍写在 #docMeta（「已匹配」「未匹配」），信息不丢。 */
    if (matchEl) matchEl.style.display = tight ? 'none' : '';
    var thumbEl = $('docThumb');
    if (thumbEl) thumbEl.style.display = tight ? 'none' : '';
    /* 400px 高的最小面板：卡片内边距 12→8、标题下间距 8→4，把空间让给滚动列表 */
    var cardEls = [docEl, needsEl, planEl, ordersEl];
    for (var ce = 0; ce < cardEls.length; ce++) {
      if (cardEls[ce]) cardEls[ce].style.padding = tight ? '8px' : '';
    }
    var cardheads = document.querySelectorAll('.cardhead');
    for (var ch = 0; ch < cardheads.length; ch++) {
      cardheads[ch].style.marginBottom = tight ? '4px' : '';
    }
    /* 紧凑态要允许卡片高度小于设计稿的 min-height，否则内联 px 会被 min-height 顶住越界 */
    needsEl.style.minHeight = compact ? '0px' : '';
    planEl.style.minHeight = compact ? '0px' : '';
    ordersEl.style.minHeight = compact ? '0px' : '';
    splitEl.setAttribute('data-orient', narrow ? 'col' : 'row');

    function applyHeights(sH, oH, nH, pH) {
      splitEl.style.height = sH + 'px';
      splitEl.style.flexGrow = '0';
      splitEl.style.flexShrink = '0';
      splitEl.style.flexBasis = 'auto';
      /* 分屏两卡是 flex 子项，但高度/宽度都被内联样式锁死（避免 flex 和显式高度打架），
         所以左右两列宽度必须在 JS 里算成整数 px；竖排时清掉宽度让 align-items:stretch 接管。 */
      if (!narrow) {
        var splitW = Math.max(0, Math.floor(splitEl.getBoundingClientRect().width));
        if (splitW > 0) {
          /* 需求正文比计划图更长，按 58/42 分，同时两边都留够最小可读宽度 */
          var leftW = Math.max(70, Math.floor((splitW - 8) * 0.58));
          if (leftW > splitW - 8 - 60) leftW = splitW - 8 - 60;
          needsEl.style.width = leftW + 'px';
          planEl.style.width = Math.max(60, splitW - 8 - leftW) + 'px';
        }
      } else {
        needsEl.style.width = '';
        planEl.style.width = '';
      }
      needsEl.style.height = nH + 'px';
      needsEl.style.flexGrow = '0';
      needsEl.style.flexShrink = '0';
      needsEl.style.flexBasis = 'auto';
      planEl.style.height = pH + 'px';
      planEl.style.flexGrow = '0';
      planEl.style.flexShrink = '0';
      planEl.style.flexBasis = 'auto';
      ordersEl.style.height = oH + 'px';
      ordersEl.style.flexGrow = '0';
      ordersEl.style.flexShrink = '0';
      ordersEl.style.flexBasis = 'auto';
    }

    /* 滚动容器高度写死成整数 px：计划卡还要扣掉要点文字（换行行数不固定）的实际高度 */
    function setListHeights(nH, pH, oH) {
      try {
        var needsListEl = $('needsList');
        var planListEl = $('planList');
        var orderListEl = $('orderList');
        var needsCardPad = (function (el) {
          try { var c = getComputedStyle(el); return (parseFloat(c.paddingTop) || 0) + (parseFloat(c.paddingBottom) || 0); } catch (e4) { return 24; }
        })(needsEl);
        var planCardPad = (function (el) {
          try { var c = getComputedStyle(el); return (parseFloat(c.paddingTop) || 0) + (parseFloat(c.paddingBottom) || 0); } catch (e5) { return 24; }
        })(planEl);
        var ordersCardPad = (function (el) {
          try { var c = getComputedStyle(el); return (parseFloat(c.paddingTop) || 0) + (parseFloat(c.paddingBottom) || 0); } catch (e6) { return 24; }
        })(ordersEl);
        var needsHeadH = needsEl.firstElementChild ? Math.ceil(needsEl.firstElementChild.getBoundingClientRect().height) : 20;
        var planHeadH = planEl.firstElementChild ? Math.ceil(planEl.firstElementChild.getBoundingClientRect().height) : 20;
        var ordersHeadH = ordersEl.firstElementChild ? Math.ceil(ordersEl.firstElementChild.getBoundingClientRect().height) : 20;
        var noteEl2 = $('planNote');
        var planNoteH = 0;
        if (noteEl2 && !noteEl2.hasAttribute('hidden')) {
          planNoteH = Math.ceil(noteEl2.getBoundingClientRect().height) + 8;
        }
        if (needsListEl) {
          needsListEl.style.height = Math.max(16, nH - needsHeadH - needsCardPad) + 'px';
          needsListEl.style.flexGrow = '0';
          needsListEl.style.flexShrink = '0';
          needsListEl.style.flexBasis = 'auto';
        }
        if (planListEl) {
          planListEl.style.height = Math.max(16, pH - planHeadH - planCardPad - planNoteH) + 'px';
          planListEl.style.flexGrow = '0';
          planListEl.style.flexShrink = '0';
          planListEl.style.flexBasis = 'auto';
        }
        if (orderListEl) {
          orderListEl.style.height = Math.max(16, oH - ordersHeadH - ordersCardPad) + 'px';
          orderListEl.style.flexGrow = '0';
          orderListEl.style.flexShrink = '0';
          orderListEl.style.flexBasis = 'auto';
        }
      } catch (e7) {}
    }

    var docH = Math.ceil(docEl.getBoundingClientRect().height);
    var extraH = 0;
    var extras = [$('notice')]; /* 设置浮层绝对定位，不占布局 */
    for (var e = 0; e < extras.length; e++) {
      var el = extras[e];
      if (!el || el.hasAttribute('hidden')) continue;
      var mt2 = 0;
      try {
        mt2 = parseFloat(getComputedStyle(el).marginTop) || 0;
      } catch (err) {}
      extraH += Math.ceil(mt2 + el.getBoundingClientRect().height);
    }
    var minNeeds = compact ? 56 : 88;
    var minPlan = compact ? 56 : 88;
    var minOrders = compact ? 48 : 72;
    var minSplit = narrow ? (minNeeds + gap + minPlan) : Math.max(minNeeds, minPlan);
    /* 0.1.5：卡片高度缓存——同一内容高度/文档卡高度/紧凑态/选中单/横竖分屏下，分配结果直接复用，不重算。 */
    var cacheKey = [contentH, docH, extraH, compact ? 1 : 0, tight ? 1 : 0, narrow ? 1 : 0, state.view, state.selectedId || '', state.matchOn ? 1 : 0].join('|');
    state.layoutCache = state.layoutCache || {};
    var cached = state.layoutCache[cacheKey];
    var splitH, ordersH, needsH, planH;
    if (cached) {
      splitH = cached.splitH;
      ordersH = cached.ordersH;
      needsH = cached.needsH;
      planH = cached.planH;
      state.layoutCacheHits = (state.layoutCacheHits || 0) + 1;
    } else {
      /* 三块卡片各有 8px 上外边距（.card margin: 8px 0 0 0），必须扣 3 个 gap 才不越界 */
      var avail = contentH - docH - gap - gap - gap - extraH;
      if (avail < minSplit + minOrders) {
        /* 空间连最小值都不够：各留一条可视行 + 内部滚动，也绝不让卡片越界。 */
        splitH = Math.max(24, Math.round(avail * 0.6));
        ordersH = Math.max(20, avail - splitH);
        if (splitH + ordersH > avail) {
          splitH = Math.max(20, Math.round(avail * 0.55));
          ordersH = Math.max(20, avail - splitH);
        }
      } else {
        splitH = Math.round(avail * 0.62);
        if (splitH < minSplit) splitH = minSplit;
        if (splitH > avail - minOrders) splitH = avail - minOrders;
        ordersH = avail - splitH;
      }
      if (narrow) {
        var innerAvail = splitH - gap;
        needsH = Math.max(24, Math.round(innerAvail * 0.55));
        planH = Math.max(24, innerAvail - needsH);
        if (needsH + planH > innerAvail) {
          needsH = Math.max(20, Math.round(innerAvail * 0.5));
          planH = Math.max(20, innerAvail - needsH);
        }
      } else {
        needsH = splitH;
        planH = splitH;
      }
      state.layoutCache[cacheKey] = { splitH: splitH, ordersH: ordersH, needsH: needsH, planH: planH };
      var cacheKeys = [];
      for (var ck in state.layoutCache) {
        if (Object.prototype.hasOwnProperty.call(state.layoutCache, ck)) cacheKeys.push(ck);
      }
      while (cacheKeys.length > 30) delete state.layoutCache[cacheKeys.shift()];
    }
    applyHeights(splitH, ordersH, needsH, planH);
    setListHeights(needsH, planH, ordersH);

    /* 第二遍：文档卡/提示条可能在本函数取过尺寸之后才变高（例如 #docMatch 刚显示），
       所以用真实边界再验一次，把溢出量从订单卡、分屏卡里收回来，保证永不裁切。 */
    var over = 0;
    try {
      var padB2 = cs ? parseFloat(cs.paddingBottom) || 0 : 8;
      var limit = mainEl.getBoundingClientRect().bottom - padB2;
      /* 收缩后必须真的把新高度写回 DOM 再量，最多 3 轮收敛。 */
      for (var pass = 0; pass < 3; pass++) {
        over = Math.ceil(ordersEl.getBoundingClientRect().bottom - limit);
        if (over <= 0) break;
        var moved = false;
        var oReduce = Math.min(over, Math.max(0, ordersH - minOrders));
        if (oReduce > 0) {
          ordersH -= oReduce;
          over -= oReduce;
          moved = true;
        }
        if (over > 0) {
          var sReduce = Math.min(over, Math.max(0, splitH - minSplit));
          if (sReduce > 0) {
            splitH -= sReduce;
            over -= sReduce;
            moved = true;
          }
        }
        if (!moved) break;
        if (narrow) {
          var inner2 = Math.max(0, splitH - gap);
          needsH = Math.max(20, Math.round(inner2 * 0.55));
          planH = Math.max(20, inner2 - needsH);
        } else {
          needsH = splitH;
          planH = splitH;
        }
        applyHeights(splitH, ordersH, needsH, planH);
        setListHeights(needsH, planH, ordersH);
      }
      over = Math.max(0, Math.ceil(ordersEl.getBoundingClientRect().bottom - limit));
    } catch (e) {}

    state.lastLayout = { contentH: contentH, docH: docH, gap: gap, extraH: extraH, splitH: splitH, ordersH: ordersH, needsH: needsH, planH: planH, narrow: narrow, over: over, at: Date.now() };
    state.layoutLog = state.layoutLog || [];
    state.layoutLog.push({ docH: docH, contentH: contentH, splitH: splitH, ordersH: ordersH, needsH: needsH, planH: planH, narrow: narrow, over: over });
    if (state.layoutLog.length > 20) state.layoutLog.shift();
  }

  /* 0.1.6：分段按钮 id 与视图 key 不是同一条命名规则（recent7 ↔ segRecent），
     之前用 'seg' + 首字母大写推导出 segRecent7，DOM 里并不存在：
     结果「近 7 天」按钮既没有点击监听、也永远不会更新选中态。这里显式建映射。 */
  var SEG_IDS = { today: 'segToday', all: 'segAll', recent7: 'segRecent', date: 'segDate' };

  function segButton(view) {
    return $(SEG_IDS[view] || '');
  }

  function renderSegments() {
    var views = ['today', 'all', 'recent7', 'date'];
    for (var i = 0; i < views.length; i++) {
      var btn = segButton(views[i]);
      if (!btn) continue;
      btn.setAttribute('aria-pressed', state.view === views[i] ? 'true' : 'false');
    }
    if (state.view === 'date') show($('dateRow'));
    else hide($('dateRow'));
  }

  function showNotice(n) {
    state.notice = n;
    renderNotice();
    if (state.noticeTimer) clearTimeout(state.noticeTimer);
    if (n.kind !== 'error') {
      state.noticeTimer = setTimeout(function () {
        if (state.notice === n) {
          state.notice = null;
          renderNotice();
        }
      }, 3000);
    }
  }

  /* ================= 当前文档缩略图（0.1.4：UXP photoshop 模块，只动副本） ================= */

  var THUMB_SIZE = 160;
  var THUMB_DEBOUNCE = 800;

  function photoshopApi() {
    try {
      if (typeof require !== 'function') return null;
      var ps = require('photoshop');
      var uxp = require('uxp');
      var fs = uxp && uxp.storage ? uxp.storage.localFileSystem : null;
      if (!ps || !fs) return null;
      return { ps: ps, fs: fs };
    } catch (e) {
      return null;
    }
  }

  function hashKey(text) {
    var h = 5381;
    var str = String(text || '');
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  }

  /* mock 缩略图：用 canvas 画一张 64×64 的占位图（不引入外部资源/URL） */
  function mockThumbUrl(doc) {
    try {
      var cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 64;
      var g = cv.getContext('2d');
      if (!g) return '';
      g.fillStyle = '#E7D9DE';
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#B8436A';
      g.fillRect(8, 10, 48, 36);
      g.fillStyle = '#F7E9EE';
      g.beginPath();
      g.arc(20, 20, 4, 0, Math.PI * 2, true);
      g.fill();
      g.fillStyle = '#B8436A';
      g.fillRect(8, 50, 48, 6);
      return cv.toDataURL ? cv.toDataURL('image/png') : '';
    } catch (e) {
      return '';
    }
  }

  function scheduleThumbnail() {
    var doc = state.doc;
    if (!doc || !doc.name) return;
    if (state.thumbTimer) clearTimeout(state.thumbTimer);
    state.thumbTimer = setTimeout(function () {
      state.thumbTimer = 0;
      ensureThumbnail();
    }, THUMB_DEBOUNCE);
  }

  function ensureThumbnail() {
    var doc = state.doc;
    if (!doc || !doc.name) return;
    var key = state.docKey || '';
    if (!key) return;
    if (state.thumbBusy) return;
    if (state.thumbKey === key && state.thumbUrl && !state.thumbError) {
      renderThumb();
      return;
    }
    state.thumbBusy = true;
    var finish = function () {
      state.thumbBusy = false;
      state.thumbKey = key;
      renderThumb();
    };
    if (useMock) {
      state.thumbError = '';
      state.thumbUrl = mockThumbUrl(doc);
      finish();
      return;
    }
    var api = photoshopApi();
    if (!api) {
      state.thumbUrl = '';
      state.thumbError = 'UXP 图像接口不可用';
      finish();
      return;
    }
    generateThumbnail(api.ps, api.fs, key).then(function (url) {
      state.thumbUrl = url || '';
      state.thumbError = url ? '' : '没拿到临时文件路径';
      finish();
    }, function (err) {
      state.thumbUrl = '';
      state.thumbError = errMsg(err) || '未知原因';
      try {
        cleanupThumbDocs(api.ps);
      } catch (e) {}
      finish();
    });
  }

  /* 只在副本上 resize/save，最后 closeWithoutSaving；两条路都失败才放弃 */
  function generateThumbnail(ps, fs, docKey) {
    var fileName = 'qtna-thumb-' + hashKey(docKey) + '.jpg';
    var entry = null;
    return fs.getTemporaryFolder().then(function (tmp) {
      return tmp.createFile(fileName, { overwrite: true });
    }).then(function (f) {
      entry = f;
      var saved = false;
      var app = ps.app;
      var core = ps.core;
      var action = ps.action;
      return core.executeAsModal(function () {
        var active = app.activeDocument;
        if (!active) throw new Error('没有活动文档');
        return Promise.resolve(active.duplicate('qtna-thumb')).then(function (dup) {
          var closeDup = function () {
            return Promise.resolve(dup.closeWithoutSaving()).then(function () {}, function () {});
          };
          var finishSave = function () {
            return dup.saveAs.jpg(entry, { quality: 6 });
          };
          return Promise.resolve().then(function () {
            if (typeof dup.resizeImage === 'function') {
              return dup.resizeImage(THUMB_SIZE, null);
            }
            throw new Error('resizeImage 不可用');
          }).then(finishSave, function () {
            /* 退路：batchPlay imageSize（当前目标已是刚复制的副本，绝不碰原文档） */
            return action.batchPlay([{
              _obj: 'imageSize',
              _target: [{ _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' }],
              width: { _unit: 'pixelsUnit', _value: THUMB_SIZE },
              constrainProportions: true
            }], {}).then(finishSave);
          }).then(function () {
            saved = true;
            return closeDup();
          }, function (err) {
            return closeDup().then(function () {
              throw err;
            });
          });
        });
      }, { commandName: '为面板生成缩略图' }).then(function () {
        if (!saved) throw new Error('缩略图没有保存成功');
        return fileUrlOf(entry && entry.nativePath);
      });
    });
  }

  function cleanupThumbDocs(ps) {
    try {
      var docs = ps.app && ps.app.documents ? ps.app.documents : [];
      for (var i = docs.length - 1; i >= 0; i--) {
        if (docs[i] && docs[i].name === 'qtna-thumb') {
          try {
            docs[i].closeWithoutSaving();
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  /* ================= 主流程 ================= */

  function refreshAll() {
    var seq = ++state.seq;
    state.loading = true;
    state.error = null;
    state.notice = null;
    state.warmDone = false;
    state.warmRunning = false;
    state.orders = [];
    state.selectedId = null;
    state.autoSelected = false;
    state.docMatchOrder = null;
    state.docMatchDone = false;
    state.conn = 'idle';
    renderAll();

    pingBridge().then(function (ping) {
      if (seq !== state.seq) return null;
      if (ping && ping.version) state.bridgeVersion = ping.version;
      renderConn();
      return fetchOrders();
    }).then(function (orders) {
      if (seq !== state.seq || !orders) return;
      state.orders = orders;
      state.loading = false;
      state.error = null;
      renderOrders();
      renderNeeds();
      renderDoc();
      applyDocMatch();
      var countsSig = state.orders.length + '|' + (state.needsCount || 0) + '|' + state.view + '|' + (state.date || '') + '|' + (state.selectedId || '');
      if (state.layoutCounts !== countsSig) {
        state.layoutCounts = countsSig;
        applyLayout('data:counts');
      }
      if (!state.ordersUnchanged) warmDetails();
    }, function (err) {
      if (seq !== state.seq) return;
      state.loading = false;
      var kind = err instanceof BridgeError ? err.kind : 'unknown';
      if (err && err.httpBlocked) kind = 'http_blocked';
      var detail = attemptSummary(err);
      recordFail(kind, detail);
      state.error = errorCopy(kind);
      state.error.detail = detail;
      state.docMatchOrder = null;
      state.docMatchDone = true;
      renderAll();
    });
  }

  /* ================= 交互 ================= */

  function bindEvents() {
    var i;
    var segs = ['today', 'all', 'recent7', 'date'];
    for (i = 0; i < segs.length; i++) {
      (function (view) {
        var btn = segButton(view);
        if (!btn) return;
        btn.addEventListener('click', function () {
          selectView(view);
        });
      })(segs[i]);
    }

    var themeBtn = $('themeBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        /* 顶部快切直接落盘；设置页里选了「跟随 PS」后，这里会切成显式浅/深 */
        var next = state.theme === 'light' ? 'dark' : 'light';
        state.settings.theme = next;
        saveSettings(state.settings);
        formState().theme = next;
        applyTheme(next);
        renderSettingsChrome();
      });
    }

    var refreshBtn = $('refreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        refreshAll();
      });
    }

    var dateGo = $('dateGo');
    if (dateGo) {
      dateGo.addEventListener('click', function () {
        queryDate();
      });
    }

    var dateInput = $('dateInput');
    if (dateInput) {
      dateInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.keyCode === 13) queryDate();
      });
      dateInput.addEventListener('input', function () {
        var v = dateInput.value;
        if (isValidDate(v)) {
          state.date = v;
        }
      });
    }

    var orderList = $('orderList');
    if (orderList) {
      orderList.addEventListener('click', function (e) {
        var retry = closestAttr(e.target, 'data-retry');
        if (retry) {
          refreshAll();
          return;
        }
        var act = closestAttr(e.target, 'data-act');
        if (!act) return;
        var item = closestAttr(act, 'data-id');
        if (!item) return;
        toggleOrder(item.getAttribute('data-id'));
      });
    }

    var planList = $('planList');
    if (planList) {
      planList.addEventListener('click', function (e) {
        var tile = closestAttr(e.target, 'data-plan-idx');
        if (!tile) return;
        var idx = parseInt(tile.getAttribute('data-plan-idx'), 10);
        if (isNaN(idx)) return;
        openPlanViewer(idx);
      });
    }

    var planViewer = $('planViewer');
    if (planViewer) {
      planViewer.addEventListener('click', function (e) {
        if (e.target === planViewer) closePlanViewer();
      });
    }
    var planViewerClose = $('planViewerClose');
    if (planViewerClose) planViewerClose.addEventListener('click', function () { closePlanViewer(); });
    var planViewerPrev = $('planViewerPrev');
    if (planViewerPrev) planViewerPrev.addEventListener('click', function () { stepPlan(-1); });
    var planViewerNext = $('planViewerNext');
    if (planViewerNext) planViewerNext.addEventListener('click', function () { stepPlan(1); });

    /* 0.1.8：计划图浮层支持 Esc 关闭、←/→ 切换（UXP 里 document keydown 可用） */
    document.addEventListener('keydown', function (e) {
      var key = e.key || '';
      if (state.planViewerOn) {
        if (key === 'Escape' || e.keyCode === 27) { closePlanViewer(); return; }
        if (key === 'ArrowLeft' || e.keyCode === 37) { stepPlan(-1); return; }
        if (key === 'ArrowRight' || e.keyCode === 39) { stepPlan(1); return; }
      }
      if ((key === 'Escape' || e.keyCode === 27) && state.settingsOn) closeSettings();
    });

    var docMatch = $('docMatch');
    if (docMatch) {
      docMatch.addEventListener('click', function (e) {
        var copy = closestAttr(e.target, 'data-copy');
        if (copy) copyText(copy.getAttribute('data-copy'));
      });
    }

    var openBtn = $('openDesktopBtn');
    if (openBtn) {
      openBtn.addEventListener('click', function () {
        openDesktop();
      });
    }

    var settingsBtn = $('settingsBtn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', function () {
        openSettings();
      });
    }
    var settingsClose = $('settingsClose');
    if (settingsClose) {
      settingsClose.addEventListener('click', function () {
        closeSettings();
      });
    }
    var settingsCancel = $('settingsCancel');
    if (settingsCancel) {
      settingsCancel.addEventListener('click', function () {
        closeSettings();
      });
    }
    var settingsSave = $('settingsSave');
    if (settingsSave) {
      settingsSave.addEventListener('click', function () {
        saveSettingsFromForm();
      });
    }
    var testConnBtn = $('testConnBtn');
    if (testConnBtn) {
      testConnBtn.addEventListener('click', function () {
        testConnection();
      });
    }
    var advToggle = $('advToggle');
    if (advToggle) {
      advToggle.addEventListener('click', function () {
        toggleAdvanced();
      });
    }
    var copyFileDir = $('copyFileDir');
    if (copyFileDir) {
      copyFileDir.addEventListener('click', function () {
        copyText(fileBridgeDisplay(), '文件桥目录');
      });
    }

    var chanBtns = document.querySelectorAll('[data-chan]');
    for (i = 0; i < chanBtns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          formState().channel = btn.getAttribute('data-chan');
          renderSettingsChrome();
        });
      })(chanBtns[i]);
    }
    var themeOpts = document.querySelectorAll('[data-theme-opt]');
    for (i = 0; i < themeOpts.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          formState().theme = btn.getAttribute('data-theme-opt');
          renderSettingsChrome();
        });
      })(themeOpts[i]);
    }
    var rateOpts = document.querySelectorAll('[data-ms]');
    for (i = 0; i < rateOpts.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          formState().refreshMs = Number(btn.getAttribute('data-ms'));
          renderSettingsChrome();
        });
      })(rateOpts[i]);
    }

    var hudBtn = $('hudBtn');
    if (hudBtn) {
      hudBtn.addEventListener('click', function () {
        toggleHud();
      });
    }
    var diagCopy = $('diagCopy');
    if (diagCopy) {
      diagCopy.addEventListener('click', function () {
        copyDiagnostics();
      });
    }

    if (window.addEventListener) {
      var layoutTimer = null;
      window.addEventListener('resize', function () {
        if (layoutTimer) clearTimeout(layoutTimer);
        layoutTimer = setTimeout(function () {
          layoutTimer = null;
          applyLayout('resize');
        }, 120);
      });
    }
  }

  /* 0.1.6：切换视图时把「上一单的上下文」清干净——选中单、滚动位置、详情展开都归零，
     否则列表换了一批，右侧还挂着上一单的客户需求/详情。 */
  function resetListState() {
    state.selectedId = null;
    state.autoSelected = false;
    state.docMatchOrder = null;
    state.docMatchDone = false;
    state.notice = null;
    scrollListsToTop();
  }

  function scrollListsToTop() {
    var a = $('orderList');
    var b = $('needsList');
    if (a) a.scrollTop = 0;
    if (b) b.scrollTop = 0;
  }

  function selectView(view) {
    if (view === 'date') {
      /* 点「日期」：输入框没值就填今天并立即应用；有合法值就按该值应用 */
      state.view = 'date';
      var input = $('dateInput');
      var v = input ? String(input.value || '').trim() : '';
      if (!isValidDate(v)) {
        v = todayStr();
        if (input) input.value = v;
      }
      state.date = v;
      resetListState();
      renderSegments();
      try {
        if (input) input.focus();
      } catch (e) {}
      renderAll();
      refreshAll();
      return;
    }
    var same = state.view === view && state.orders.length && !state.error;
    state.view = view;
    state.date = todayStr();
    resetListState();
    renderSegments();
    if (same) {
      /* 重复点同一个分段：不重复拉数据，但也要把滚动与选中态重置 */
      renderOrders();
      renderNeeds();
      renderDoc();
      renderNotice();
      return;
    }
    refreshAll();
  }

  function queryDate() {
    var input = $('dateInput');
    var v = input ? String(input.value || '').trim() : '';
    if (!v) {
      /* 0.1.6：清空日期 = 回落到「今天」，分段选中态与过滤一起切过去，避免两处不同源 */
      if (input) {
        input.removeAttribute('aria-invalid');
        input.value = '';
      }
      state.view = 'today';
      state.date = todayStr();
      resetListState();
      renderSegments();
      refreshAll();
      return;
    }
    if (!isValidDate(v)) {
      showNotice({ kind: 'error', text: '日期格式要写成 YYYY-MM-DD，例如 2026-12-05。' });
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        try {
          input.focus();
        } catch (e) {}
      }
      return;
    }
    if (input) input.removeAttribute('aria-invalid');
    state.date = v;
    state.view = 'date';
    renderSegments();
    refreshAll();
  }

  function toggleOrder(id) {
    if (!id) return;
    if (state.selectedId === id) {
      state.selectedId = null;
      state.autoSelected = false;
      renderOrders();
      renderNeeds();
      return;
    }
    state.selectedId = id;
    state.autoSelected = false;
    renderOrders();
    renderNeeds();
    ensureDetail(id).then(function () {
      renderOrders();
      renderNeeds();
      renderDoc();
    }, function () {
      renderOrders();
      renderNeeds();
    });
  }

  /* ---------- 剪贴板 ---------- */
  function copyText(text, label) {
    if (!text) return;
    var what = label ? label : '单号 ' + text;
    var done = function () {
      showNotice({ kind: 'info', text: '已复制' + what });
    };
    var fail = function () {
      showNotice({ kind: 'error', text: '复制失败：可以手动选中单号复制。' });
    };
    var uxp = null;
    try {
      if (typeof require === 'function') uxp = require('uxp');
    } catch (e) {
      uxp = null;
    }
    try {
      if (uxp && uxp.clipboard && typeof uxp.clipboard.copy === 'function') {
        uxp.clipboard.copy(text);
        done();
        return;
      }
      if (uxp && uxp.clipboard && typeof uxp.clipboard.copyText === 'function') {
        uxp.clipboard.copyText(text);
        done();
        return;
      }
    } catch (e) {}
    try {
      if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {
          if (legacyCopy(text)) done();
          else fail();
        });
        return;
      }
    } catch (e) {}
    if (legacyCopy(text)) done();
    else fail();
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.left = '-10000px';
      document.body.appendChild(ta);
      ta.select();
      var ok = !!(document.execCommand && document.execCommand('copy'));
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 打开桌面端 ---------- */
  function openDesktop() {
    if (useMock) {
      showNotice({ kind: 'info', text: '网页预览模式不会真的打开桌面端；真机里会打开桌面端所在文件夹。' });
      return;
    }
    if (state.conn === 'ok') {
      showNotice({ kind: 'info', text: '桌面端已经连上了。要打开它的窗口，点任务栏里的「两小只摄影」。' });
      return;
    }
    discoverBridge().then(function () {
      return bridgeGet('/plugin/open?path=' + encodeURIComponent(APP_DIR), 4000);
    }).then(function (res) {
      if (res.ok) {
        showNotice({ kind: 'info', text: '已打开桌面端所在文件夹：双击 FastAPP_Console 启动，再回来点刷新。' });
      } else {
        throw new Error('open failed');
      }
    }, function () {
      showNotice({ kind: 'error', text: '连桌面端都还没开：请从开始菜单或桌面快捷方式启动「两小只摄影」桌面端。' });
    }).then(null, function () {
      showNotice({ kind: 'error', text: '没能自动打开：请从开始菜单或桌面快捷方式启动「两小只摄影」桌面端。' });
    });
  }

  /* ================= 假数据（?mock=1，仅浏览器预览/截图用） ================= */

  function mockOrderList(view, date) {
    var all = MOCK_ORDERS.map(function (o) {
      return clone(o);
    });
    /* 仅 mock：截图/验收脚本模拟"另一端改了状态"，用来证明 10s 内自动刷新 */
    if (typeof window !== 'undefined' && typeof window.__qtnaMockPatchOrders === 'function') {
      all = window.__qtnaMockPatchOrders(all) || all;
    }
    /* 0.1.6：mock 只提供全量，视图过滤一律走 filterOrdersForView（与线上同一条路径）。 */
    void view;
    void date;
    return all;
  }

  function mockDetail(id) {
    var base = null;
    for (var i = 0; i < MOCK_ORDERS.length; i++) {
      if (MOCK_ORDERS[i].id === id) {
        base = MOCK_ORDERS[i];
        break;
      }
    }
    if (!base) throw new BridgeError('bad_response', 'mock 订单不存在');
    var extra = MOCK_DETAILS[id] || { files: [], picked: [], messages: [] };
    var files = [];
    for (var k = 0; k < extra.files.length; k++) {
      files.push({ fsName: extra.files[k], kind: k < 3 ? 'final' : 'retouch', url: '' });
    }
    var mockPlan = MOCK_PLANS[id] || null;
    var planFiles = [];
    if (mockPlan) {
      for (var p = 0; p < mockPlan.files.length; p++) {
        planFiles.push({ name: mockPlan.files[p], url: mockPlanUrl(p, 240, 160) });
      }
    }
    return {
      id: base.id,
      orderNo: base.orderNo,
      customer: base.customer,
      status: base.status,
      statusLabel: base.statusLabel,
      packageName: base.packageName,
      scheduledDate: base.scheduledDate,
      slotRange: base.slotRange,
      photographer: base.photographer,
      files: files,
      planFiles: planFiles,
      planNote: mockPlan ? mockPlan.note : '',
      picked: extra.picked.slice(),
      messages: extra.messages.map(function (m) {
        return { createdAt: m.createdAt, stage: m.stage || '', sender: m.sender, body: m.body };
      }),
      hasDetail: true
    };
  }

  function clone(o) {
    var out = {};
    for (var k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k];
    }
    return out;
  }

  /* mock 订单日期按「今天」相对生成：预览截图/自检不受运行日期影响 */
  function mockDay(offset) {
    return shiftDate(todayStr(), offset);
  }

  var MOCK_ORDERS = [
    {
      id: 'mock-1', orderNo: 'ORD202612031945590636', customer: '周亦然', status: 'copying', statusLabel: '待拷贝',
      packageName: '单人正片', scheduledDate: mockDay(0), slotRange: '13:00-15:00', photographer: '轻林'
    },
    {
      id: 'mock-2', orderNo: 'ORD202612041022331207', customer: '林小满', status: 'selecting', statusLabel: '选片中',
      packageName: '亲子写真', scheduledDate: mockDay(0), slotRange: '15:30-17:00', photographer: '轻林'
    },
    {
      id: 'mock-3', orderNo: 'ORD202612041630040881', customer: '苏念与陈屿', status: 'retouch_review', statusLabel: '修图确认',
      packageName: '双人婚纱', scheduledDate: mockDay(0), slotRange: '09:00-11:00', photographer: '阿遥'
    },
    {
      id: 'mock-4', orderNo: 'ORD202612021830550412', customer: '顾清和', status: 'delivered', statusLabel: '已交付',
      packageName: '闺蜜写真', scheduledDate: mockDay(-1), slotRange: '10:00-12:00', photographer: '阿遥'
    },
    {
      id: 'mock-5', orderNo: 'ORD202612011015330219', customer: '程屿安', status: 'waiting_shoot', statusLabel: '待拍摄',
      packageName: '证件照', scheduledDate: mockDay(-2), slotRange: '14:00-14:40', photographer: '轻林'
    },
    {
      id: 'mock-6', orderNo: 'ORD202611301430221508', customer: '沈知夏', status: 'copied', statusLabel: '已拷贝',
      packageName: '情侣写真', scheduledDate: mockDay(-3), slotRange: '11:00-13:00', photographer: '阿遥'
    },
    {
      id: 'mock-7', orderNo: 'ORD202611290905110763', customer: '许星野', status: 'cancelled', statusLabel: '已取消',
      packageName: '宠物写真', scheduledDate: mockDay(-6), slotRange: '16:00-17:00', photographer: '轻林'
    },
    {
      id: 'mock-8', orderNo: 'ORD202611280920440915', customer: '周予安一家', status: 'delivered', statusLabel: '已交付',
      packageName: '全家福', scheduledDate: mockDay(-8), slotRange: '09:30-11:30', photographer: '阿遥'
    }
  ];

  var MOCK_DETAILS = {
    'mock-1': {
      files: ['DSC_4821.JPG', 'DSC_4822.JPG', 'DSC_4830.JPG', 'DSC_4845.JPG', 'DSC_4850.JPG', 'DSC_4852.JPG'],
      picked: ['DSC_4822.JPG', 'DSC_4845.JPG', 'DSC_4852.JPG'],
      messages: [
        { createdAt: '2026-12-03T10:02:00+08:00', sender: 'customer', body: '第 3 张和第 6 张想再修一下肤色，其他的都很喜欢。' },
        { createdAt: '2026-12-03T10:05:00+08:00', sender: 'studio', body: '收到，肤色会整体调暖一点，明天下午把预览发你。' },
        { createdAt: '2026-12-03T10:07:00+08:00', sender: 'customer', body: '另外背景左上角有个杂物，能一起去掉吗？' },
        { createdAt: '2026-12-03T10:12:00+08:00', sender: 'studio', body: '可以，两处杂物都会修掉。' },
        { createdAt: '2026-12-04T20:15:00+08:00', sender: 'customer', body: '预览看过了！第 2 张眼袋再轻一点就完美了。' },
        { createdAt: '2026-12-04T20:20:00+08:00', sender: 'studio', body: '好，出片前再收一版，明天中午前发你。' }
      ]
    },
    'mock-2': {
      files: ['DSC_4901.JPG', 'DSC_4902.JPG', 'DSC_4908.JPG', 'DSC_4911.JPG', 'DSC_4919.JPG'],
      picked: ['DSC_4902.JPG', 'DSC_4911.JPG'],
      messages: [
        { createdAt: '2026-12-04T09:30:00+08:00', sender: 'customer', body: '宝宝比较容易困，拍摄能不能安排在上午？' },
        { createdAt: '2026-12-04T09:41:00+08:00', sender: 'studio', body: '已经排到 15:30 了，下午宝宝精神会好一些；如果不行再帮你调到上午。' },
        { createdAt: '2026-12-04T09:50:00+08:00', sender: 'customer', body: '那先这样，谢谢！' },
        { createdAt: '2026-12-05T08:10:00+08:00', sender: 'customer', body: '选片想多留两张合影，可以吗？' }
      ]
    },
    'mock-3': {
      files: ['DSC_5010.JPG', 'DSC_5012.JPG', 'DSC_5018.JPG', 'DSC_5021.JPG', 'DSC_5025.JPG', 'DSC_5030.JPG', 'DSC_5033.JPG', 'DSC_5038.JPG'],
      picked: ['DSC_5012.JPG', 'DSC_5018.JPG', 'DSC_5025.JPG', 'DSC_5030.JPG', 'DSC_5038.JPG'],
      messages: [
        { createdAt: '2026-12-04T14:20:00+08:00', sender: 'customer', body: '婚纱照的色调想要偏胶片一点，不要太白。' },
        { createdAt: '2026-12-04T14:26:00+08:00', sender: 'studio', body: '会按胶片颗粒感调，先发两版色调给你对比。' },
        { createdAt: '2026-12-04T14:33:00+08:00', sender: 'customer', body: '好的，另外第 5 张的手部能修一下吗？' },
        { createdAt: '2026-12-04T14:40:00+08:00', sender: 'studio', body: '可以，手部会单独处理。' },
        { createdAt: '2026-12-05T10:05:00+08:00', sender: 'customer', body: '修图确认：整体满意，等最终版。' }
      ]
    },
    'mock-4': {
      files: ['DSC_4701.JPG', 'DSC_4702.JPG', 'DSC_4706.JPG'],
      picked: ['DSC_4702.JPG'],
      messages: [
        { createdAt: '2026-12-02T19:00:00+08:00', sender: 'customer', body: '成片收到了，很喜欢，谢谢你们！' },
        { createdAt: '2026-12-02T19:05:00+08:00', sender: 'studio', body: '谢谢喜欢，之后有需要随时找我们。' }
      ]
    },
    'mock-5': {
      files: ['DSC_4950.JPG', 'DSC_4951.JPG'],
      picked: [],
      messages: [
        { createdAt: '2026-12-01T10:20:00+08:00', sender: 'customer', body: '证件照需要蓝底，麻烦到时候提醒我。' }
      ]
    },
    'mock-6': {
      files: ['DSC_4870.JPG', 'DSC_4871.JPG', 'DSC_4875.JPG', 'DSC_4879.JPG'],
      picked: ['DSC_4875.JPG', 'DSC_4879.JPG'],
      messages: [
        { createdAt: '2026-11-30T15:00:00+08:00', sender: 'customer', body: '选了 2 张，剩下的不用修啦。' }
      ]
    },
    'mock-7': {
      files: [],
      picked: [],
      messages: [
        { createdAt: '2026-11-29T09:10:00+08:00', sender: 'customer', body: '临时有事来不了，抱歉！下次再约。' }
      ]
    },
    'mock-8': {
      files: ['DSC_4601.JPG', 'DSC_4602.JPG', 'DSC_4605.JPG'],
      picked: ['DSC_4605.JPG'],
      messages: [
        { createdAt: '2026-11-28T12:00:00+08:00', sender: 'customer', body: '全家福拍得很好，老人很满意。' }
      ]
    }
  };

  /* mock 计划图：内联 SVG 占位（真机不跑 mock，不会加载外部资源） */
  function mockPlanUrl(idx, w, h) {
    var colors = ['#E7D9DE', '#DCE4F2', '#E5E7DA'];
    var bg = colors[idx % colors.length];
    var innerW = w - 24;
    var innerH = h - 60;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
      '<rect width="' + w + '" height="' + h + '" fill="' + bg + '"/>' +
      '<rect x="12" y="12" width="' + innerW + '" height="' + innerH + '" fill="#FFFFFF" stroke="#B8436A" stroke-width="2"/>' +
      '<circle cx="' + Math.round(w / 2) + '" cy="' + Math.round(12 + innerH / 2) + '" r="14" fill="' + bg + '"/>' +
      '<path d="M12 ' + (12 + innerH) + ' L' + Math.round(w / 2) + ' ' + Math.round(12 + innerH / 2) + ' L' + (w - 12) + ' ' + (12 + innerH) + '" fill="none" stroke="#44527F" stroke-width="2"/>' +
      '<text x="20" y="' + (h - 24) + '" font-family="sans-serif" font-size="14" fill="#1F2329">计划图 ' + (idx + 1) + '</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  var MOCK_PLANS = {
    'mock-1': {
      note: '计划要点：暖色肤色、保留自然肤质；右侧逆光加反光板补脸；以 3/4 侧脸为主，少用正脸大特写。',
      files: ['PLAN_4821_01.jpg', 'PLAN_4821_02.jpg', 'PLAN_4821_03.jpg']
    }
  };

  /* ================= 自检（浏览器/头显预览用，真机里只是不显示） ================= */

  function parseColor(v) {
    var s = String(v || '').trim();
    if (!s) return null;
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      if (h.length === 8) h = h.slice(0, 6);
      if (h.length !== 6) return null;
      var r = parseInt(h.slice(0, 2), 16);
      var g = parseInt(h.slice(2, 4), 16);
      var b = parseInt(h.slice(4, 6), 16);
      if (isNaN(r) || isNaN(g) || isNaN(b)) return null;
      return [r, g, b];
    }
    var m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (m) {
      var parts = m[1].split(',');
      return [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2])];
    }
    return null;
  }

  function luminance(rgb) {
    var c = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255].map(function (v) {
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  function ratio(a, b) {
    var ca = parseColor(a);
    var cb = parseColor(b);
    if (!ca || !cb) return 0;
    var la = luminance(ca);
    var lb = luminance(cb);
    var hi = Math.max(la, lb);
    var lo = Math.min(la, lb);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }

  function runSelfCheck() {
    var issues = [];
    var warnings = [];
    var i;
    var root = document.documentElement;
    var cs = null;
    try {
      cs = getComputedStyle(root);
    } catch (e) {}

    /* 0.1.2 起样式不再使用 CSS 自定义属性（真机 var() 解析失败会让声明整条失效），
       对比度自检直接读与 styles.css 一致的语义色常量。 */
    var PALETTE = {
      light: {
        bg: '#F5F6F8', surface: '#FFFFFF', 'surface-2': '#EDEFF2', line: '#D8DCE3',
        ink: '#1F2329', 'ink-2': '#4A5159', 'ink-3': '#6B7280',
        primary: '#B8436A', 'primary-ink': '#FFFFFF', 'primary-soft': '#F7E9EE',
        secondary: '#44527F', ok: '#1F7A57', warn: '#A96A15', danger: '#C2354B'
      },
      dark: {
        bg: '#232323', surface: '#2A2A2A', 'surface-2': '#333333', line: '#3A3A3A',
        ink: '#E8E8E8', 'ink-2': '#B4B4B4', 'ink-3': '#8C8C8C',
        primary: '#E46A90', 'primary-ink': '#2A0E18', 'primary-soft': '#3A2029',
        secondary: '#8BA0E6', ok: '#50C898', warn: '#E5A63F', danger: '#F26D82'
      }
    };
    var tokens = state.theme === 'dark' ? PALETTE.dark : PALETTE.light;

    var contrastPairs = [
      ['ink', 'surface', 4.5, '正文/卡片'],
      ['ink-2', 'surface', 4.5, '次要文字/卡片'],
      ['ink', 'primary-soft', 4.5, '正文/需求卡'],
      ['ink-2', 'primary-soft', 4.5, '次要文字/需求卡'],
      ['ink-2', 'surface-2', 4.5, '次要文字/文件区'],
      ['primary-ink', 'primary', 4.5, '选中态/主色'],
      ['ink', 'bg', 4.5, '正文/面板底'],
      ['primary', 'surface', 3, '主色/非文字'],
      ['ok', 'surface', 3, '成功色/非文字'],
      ['warn', 'surface', 3, '提醒色/非文字'],
      ['danger', 'surface', 3, '错误色/非文字']
    ];
    var contrast = [];
    for (var c = 0; c < contrastPairs.length; c++) {
      var p = contrastPairs[c];
      var r = ratio(tokens[p[0]], tokens[p[1]]);
      var pass = r >= p[2];
      contrast.push({ pair: p[0] + '/' + p[1], ratio: r, need: p[2], pass: pass, use: p[3] });
      if (!pass) issues.push('对比度不足 ' + p[0] + '/' + p[1] + ' = ' + r + ' < ' + p[2]);
    }

    var docEl = document.documentElement;
    var vw = docEl.clientWidth || window.innerWidth || 0;
    var vh = window.innerHeight || docEl.clientHeight || 0;
    var pageScrollW = Math.max(docEl.scrollWidth || 0, document.body ? document.body.scrollWidth || 0 : 0);
    if (pageScrollW > vw + 1) issues.push('页面横向溢出 scrollWidth=' + pageScrollW + ' > clientWidth=' + vw);

    function rect(el) {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      var r = el.getBoundingClientRect();
      if (!r || !r.height) return null;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    }

    var appEl = $('app');
    var mainEl = $('main');
    var needsEl = $('needsList');
    var orderEl = $('orderList');
    var appRect = rect(appEl);
    var mainRect = rect(mainEl);

    var layout = {
      runs: state.layoutRuns || 0,
      skips: state.layoutSkips || 0,
      cacheHits: state.layoutCacheHits || 0,
      lastReason: state.layoutLastReason || '',
      recentReasons: (state.layoutReasons || []).slice(-10),
      cacheSize: Object.keys(state.layoutCache || {}).length,
      viewport: { width: vw, height: vh },
      page: { scrollWidth: pageScrollW, clientWidth: vw },
      app: appRect ? { height: Math.round(appRect.height), width: Math.round(appRect.width) } : null,
      needs: null,
      orders: null
    };

    if (appRect && vh && Math.abs(appRect.height - vh) > 1) {
      issues.push('面板高度没有占满视口 app=' + Math.round(appRect.height) + ' vh=' + vh);
    }
    if (needsEl) {
      layout.needs = {
        scrollWidth: needsEl.scrollWidth || 0,
        clientWidth: needsEl.clientWidth || 0,
        scrollHeight: needsEl.scrollHeight || 0,
        clientHeight: needsEl.clientHeight || 0
      };
      if (needsEl.scrollWidth > needsEl.clientWidth + 1) issues.push('需求区横向溢出');
      var minNeedsH = vh < 520 ? 24 : 40;
      if (needsEl.clientHeight < minNeedsH) issues.push('需求区可视高度不足 ' + needsEl.clientHeight + 'px（阈值 ' + minNeedsH + '）');
    }
    if (orderEl) {
      layout.orders = {
        scrollWidth: orderEl.scrollWidth || 0,
        clientWidth: orderEl.clientWidth || 0,
        scrollHeight: orderEl.scrollHeight || 0,
        clientHeight: orderEl.clientHeight || 0
      };
      if (orderEl.scrollWidth > orderEl.clientWidth + 1) issues.push('订单区横向溢出');
      var minOrdersH = vh < 520 ? 16 : 24;
      if (orderEl.clientHeight < minOrdersH) issues.push('订单区可视高度不足 ' + orderEl.clientHeight + 'px（阈值 ' + minOrdersH + '）');
    }
    var cards = ['docCard', 'needsCard', 'planCard', 'ordersCard'];
    var maxBottom = 0;
    for (var q = 0; q < cards.length; q++) {
      var cr = rect($(cards[q]));
      if (cr) maxBottom = Math.max(maxBottom, cr.bottom);
    }
    if (mainRect && maxBottom && maxBottom > mainRect.bottom + 1) {
      issues.push('卡片被裁切：bottom=' + Math.round(maxBottom) + ' > main.bottom=' + Math.round(mainRect.bottom));
    }
    /* 整数像素布局：卡片/行/消息/分段块的 top 与 height 都应是整数（1.25/1.5 缩放下的锯齿来源之一） */
    var fracSel = '#docCard,#needsCard,#planCard,#ordersCard,.cardhead,.msg,.order,.orderitem,.seg,.statusbar,.matchmain,.setopt,.setadvline,.plantile,.planrow,.planviewtitle,.planviewhint,.planviewcount';
    var fracEls = document.querySelectorAll(fracSel);
    var fractionalRects = 0;
    var fracSamples = [];
    for (i = 0; i < fracEls.length; i++) {
      var fr = fracEls[i].getBoundingClientRect();
      if (!fr || !fr.height) continue;
      var dTop = Math.abs(fr.top - Math.round(fr.top));
      var dH = Math.abs(fr.height - Math.round(fr.height));
      if (dTop > 0.01 || dH > 0.01) {
        fractionalRects++;
        if (fracSamples.length < 8) fracSamples.push((fracEls[i].id || fracEls[i].className) + ' top=' + fr.top.toFixed(2) + ' h=' + fr.height.toFixed(2));
      }
    }
    layout.alloc = state.lastLayout || null;
    layout.allocLog = state.layoutLog || [];
    layout.mainClientHeight = $('main') ? $('main').clientHeight : null;
    layout.needsInline = $('needsCard') ? $('needsCard').style.height : null;
    layout.ordersInline = $('ordersCard') ? $('ordersCard').style.height : null;
    layout.docRectH = $('docCard') ? Math.round($('docCard').getBoundingClientRect().height) : null;
    layout.fractionalRects = fractionalRects;
    layout.fractionalSamples = fracSamples;
    if (fractionalRects > 0) warnings.push('非整数像素布局 ' + fractionalRects + ' 处：' + fracSamples.join('；'));

    /* 按钮高度 ≥24、字号 ≥11 */
    var btns = document.querySelectorAll('button');
    var minBtn = null;
    for (i = 0; i < btns.length; i++) {
      var br = rect(btns[i]);
      if (!br) continue;
      if (minBtn == null || br.height < minBtn) minBtn = br.height;
      if (br.height < 23.5) {
        issues.push('按钮高度不足 24px：' + (btns[i].id || btns[i].className || 'button') + ' = ' + Math.round(br.height) + 'px');
      }
    }

    var fontSel = '.brandname,.brandsub,.cardtitle,.cardmeta,.seg,.docname,.docdim,.matchtext,.matchsub,.matchhint,.msgsender,.msgtime,.msgbody,.ordertime,.ordercustomer,.orderpkg,.ordermeta,.detailhead,.fname,.ftag,.statustext,.btn,.badge,.emptytitle,.emptydesc,.notice,.loading,.settitle,.setlabel,.sethint,.setresult,.setadvline,.setopt,.plannote,.plantile,.planname,.planviewtitle,.planviewhint,.planviewcount';
    var fonts = document.querySelectorAll(fontSel);
    var minFont = null;
    for (i = 0; i < fonts.length; i++) {
      var fEl = fonts[i];
      if (!fEl.firstChild) continue;
      var fs = parseFloat(getComputedStyle(fEl).fontSize);
      if (!fs) continue;
      if (minFont == null || fs < minFont) minFont = fs;
      if (fs < 11) issues.push('字号小于 11px：' + (fEl.className || fEl.tagName) + ' = ' + fs + 'px');
    }

    /* 高亮块唯一性：primary-soft 背景只允许需求卡一处 */
    var softRgb = parseColor(tokens['primary-soft']);
    var highlightCount = 0;
    var all = document.querySelectorAll('*');
    for (i = 0; i < all.length; i++) {
      var bg = getComputedStyle(all[i]).backgroundColor;
      var rgb = parseColor(bg);
      if (!rgb || !softRgb) continue;
      if (rgb[0] === softRgb[0] && rgb[1] === softRgb[1] && rgb[2] === softRgb[2]) {
        highlightCount++;
      }
    }
    if (highlightCount !== 1) issues.push('primary-soft 高亮块数量应为 1，实际 ' + highlightCount);

    var counts = {
      orders: document.querySelectorAll('#orderList .orderitem').length,
      needsMessages: document.querySelectorAll('#needsList .msg').length,
      customerMessages: document.querySelectorAll('#needsList .msg-customer').length,
      studioMessages: document.querySelectorAll('#needsList .msg-studio').length,
      expandedOrders: document.querySelectorAll('#orderList .orderitem.is-active').length,
      badges: document.querySelectorAll('#orderList .badge').length,
      highlightBlocks: highlightCount
    };
    if (!counts.orders) issues.push('订单列表是空的（mock 预览应至少有 3 单）');
    if (!counts.needsMessages) issues.push('客户需求卡没有任何留言（mock 预览应至少有 1 条）');
    if (!counts.customerMessages) issues.push('没有客户发言的高亮样式');
    if (!counts.expandedOrders) warnings.push('没有展开的订单行（文档匹配成功时应自动展开一单）');

    var statusText = $('statusText') ? $('statusText').textContent : '';
    var connFresh = state.lastAttempt && state.lastAttempt.ok && Date.now() - state.lastAttempt.at <= CONN_TTL_MS;
    if (connFresh && statusText.indexOf('已连接 ') !== 0) {
      issues.push('底部状态行文案不对（最近一次成功响应在 10s 内，却没显示已连接）：' + statusText);
    }
    if (!connFresh && statusText.indexOf('已连接 ') === 0) {
      issues.push('状态误报：没有 10s 内的成功响应却显示已连接：' + statusText);
    }

    /* UXP 兼容性实测：真机若对 white-space/flex-basis/width 解析失败，
       这里会直接量出「品牌名竖排」「图标按钮变椭圆」「卡片高度为 0」。 */
    var compat = {
      brandNameHeight: 0, brandNameWidth: 0,
      iconSizes: [], cardHeights: [],
      appWidth: 0, mainWidth: 0, bodyFontSize: 0
    };
    var bn = document.querySelector('.brandname');
    if (bn) {
      var bnr = bn.getBoundingClientRect();
      compat.brandNameHeight = Math.round(bnr.height);
      compat.brandNameWidth = Math.round(bnr.width);
    }
    if (compat.brandNameHeight > 20) {
      issues.push('品牌名被换行/竖排（.brandname 高 ' + compat.brandNameHeight + 'px，应 ≤20px）：UXP 未应用 white-space:nowrap 或 flex-basis');
    }
    var icons = document.querySelectorAll('.iconbtn');
    for (var ic = 0; ic < icons.length; ic++) {
      var ir = icons[ic].getBoundingClientRect();
      compat.iconSizes.push(Math.round(ir.width) + 'x' + Math.round(ir.height));
      if (Math.abs(ir.width - 32) > 1 || Math.abs(ir.height - 32) > 1) {
        issues.push('图标按钮尺寸异常（应为 32×32，UXP 未应用 width/flex-basis，或 flex 简写失效）：' + (icons[ic].id || 'iconbtn') + ' = ' + Math.round(ir.width) + 'x' + Math.round(ir.height));
      }
      if (icons[ic].scrollWidth > ir.width + 1) {
        issues.push('图标按钮文字被截断：' + (icons[ic].id || 'iconbtn') + ' scrollWidth=' + icons[ic].scrollWidth + ' > ' + Math.round(ir.width));
      }
    }
    var cardIds = ['docCard', 'needsCard', 'planCard', 'ordersCard'];
    for (var wc = 0; wc < cardIds.length; wc++) {
      var cel = $(cardIds[wc]);
      var cr = cel ? cel.getBoundingClientRect() : null;
      var chh = cr ? Math.round(cr.height) : 0;
      var cww = cr ? Math.round(cr.width) : 0;
      compat.cardHeights.push(cww + 'x' + chh);
      if (!cel || chh < 20) {
        issues.push('卡片高度异常（UXP 未应用 display/flex）：' + cardIds[wc] + ' = ' + chh + 'px');
      }
    }
    var appEl = $('app');
    var mainEl2 = $('main');
    compat.appWidth = appEl ? Math.round(appEl.getBoundingClientRect().width) : 0;
    compat.mainWidth = mainEl2 ? Math.round(mainEl2.getBoundingClientRect().width) : 0;
    try {
      compat.bodyFontSize = Math.round((parseFloat(getComputedStyle(document.body).fontSize) || 0) * 10) / 10;
    } catch (e3) {}

    /* 0.1.6：区间过滤单测——构造 3 单（今天 / 3 天前 / 10 天前），
       近 7 天必须恰好 2 单且包含 3 天前那单、排除 10 天前；全部 3 单；今天 1 单。 */
    var probeToday = todayStr();
    var probeOrders = [
      { id: 'probe-today', scheduledDate: probeToday },
      { id: 'probe-d3', scheduledDate: shiftDate(probeToday, -3) },
      { id: 'probe-d10', scheduledDate: shiftDate(probeToday, -10) }
    ];
    var vfToday = filterOrdersForView(probeOrders, 'today', probeToday);
    var vfRecent = filterOrdersForView(probeOrders, 'recent7', probeToday);
    var vfAll = filterOrdersForView(probeOrders, 'all', probeToday);
    var vfRecentIds = [];
    for (i = 0; i < vfRecent.length; i++) vfRecentIds.push(vfRecent[i].id);
    var viewFilter = {
      today: vfToday.length,
      recent7: vfRecent.length,
      all: vfAll.length,
      recent7Ids: vfRecentIds,
      recent7Has3DaysAgo: vfRecentIds.indexOf('probe-d3') >= 0,
      recent7Excludes10DaysAgo: vfRecentIds.indexOf('probe-d10') < 0,
      range: viewRange('recent7', probeToday),
      expected: { today: 1, recent7: 2, all: 3 }
    };
    viewFilter.pass = viewFilter.today === 1 && viewFilter.recent7 === 2 && viewFilter.all === 3 && viewFilter.recent7Has3DaysAgo && viewFilter.recent7Excludes10DaysAgo;
    if (!viewFilter.pass) issues.push('视图区间自检失败：' + JSON.stringify(viewFilter));

    /* 0.1.7 设置自检：持久化值合法；浮层打开时表单与已保存值一致且不横向溢出 */
    var settingsCheck = {
      key: SETTINGS_KEY,
      host: state.settings.host,
      port: state.settings.port,
      channel: state.settings.channel,
      theme: state.settings.theme,
      refreshMs: state.settings.refreshMs,
      channelMode: state.channelMode,
      panelOpen: !!state.settingsOn,
      advancedOpen: !!state.settingsOn && !!state.advOn,
      fileDir: fileBridgeDisplay(),
      lastOkMs: state.lastAttempt && state.lastAttempt.ok ? (state.lastAttempt.ms || 0) : null,
      form: null,
      advanced: null,
      overflowX: 0
    };
    if (CHANNEL_MODES.indexOf(settingsCheck.channel) < 0) issues.push('设置通道非法：' + settingsCheck.channel);
    if (THEME_PREFS.indexOf(settingsCheck.theme) < 0) issues.push('设置主题非法：' + settingsCheck.theme);
    if (REFRESH_MS_OPTIONS.indexOf(settingsCheck.refreshMs) < 0) issues.push('刷新间隔非法：' + settingsCheck.refreshMs);
    if (!normHost(settingsCheck.host)) issues.push('设置主机非法：' + settingsCheck.host);
    if (!normPort(settingsCheck.port)) issues.push('设置端口非法：' + settingsCheck.port);
    if (state.settingsOn) {
      var settingsPanelEl = $('settingsPanel');
      var settingsBodyEl = $('settingsBody');
      var hostEl = $('setHost');
      var portEl = $('setPort');
      var dirEl = $('setFileDir');
      settingsCheck.form = {
        host: hostEl ? hostEl.value : '',
        port: portEl ? portEl.value : '',
        dir: dirEl ? dirEl.value : ''
      };
      if (hostEl && hostEl.value !== state.settings.host) issues.push('设置表单主机与已保存值不一致：' + hostEl.value + ' vs ' + state.settings.host);
      if (portEl && normPort(portEl.value) !== state.settings.port) issues.push('设置表单端口与已保存值不一致：' + portEl.value + ' vs ' + state.settings.port);
      if (!settingsCheck.form.dir) issues.push('文件桥目录没有显示');
      if (settingsPanelEl) {
        settingsCheck.overflowX = Math.max(0, (settingsPanelEl.scrollWidth || 0) - (settingsPanelEl.clientWidth || 0));
        if (settingsCheck.overflowX > 1) issues.push('设置浮层横向溢出 ' + settingsCheck.overflowX + 'px');
      }
      if (settingsBodyEl && settingsBodyEl.scrollWidth > settingsBodyEl.clientWidth + 1) {
        issues.push('设置内容横向溢出：' + settingsBodyEl.scrollWidth + ' > ' + settingsBodyEl.clientWidth);
      }
      if (state.advOn) {
        settingsCheck.advanced = {
          channel: $('advChannel') ? $('advChannel').textContent : '',
          lastOk: $('advLastOk') ? $('advLastOk').textContent : '',
          fetch: $('advTrialFetch') ? $('advTrialFetch').textContent : '',
          xhr: $('advTrialXhr') ? $('advTrialXhr').textContent : '',
          uxp: $('advTrialUxp') ? $('advTrialUxp').textContent : ''
        };
        if (!settingsCheck.advanced.channel) issues.push('高级信息没有「当前通道」');
        if (!settingsCheck.advanced.lastOk) issues.push('高级信息没有「最近一次成功响应」');
      }
    }

    /* 0.1.8 分屏自检：横向两列 / 窄屏上下两段、需求卡与计划卡不重叠、计划图与浮层状态 */
    var planCheck = {
      narrow: (window.innerWidth || 0) < PLAN_STACK_BELOW,
      stackBelow: PLAN_STACK_BELOW,
      orient: $('splitRow') ? $('splitRow').getAttribute('data-orient') : '',
      splitH: 0,
      needsH: 0,
      planH: 0,
      files: state.planCount || 0,
      tiles: document.querySelectorAll('#planList .plantile').length,
      note: $('planNote') && $('planNote').style.display !== 'none' ? ($('planNote').textContent || '') : '',
      empty: '',
      viewer: !!state.planViewerOn,
      viewerVisible: !!($('planViewer') && !$('planViewer').hidden),
      overflowX: 0
    };
    var planEmptyEl = $('planList') ? $('planList').querySelector('.emptytitle') : null;
    if (planEmptyEl) planCheck.empty = planEmptyEl.textContent || '';
    var splitRowEl = $('splitRow');
    var needsCardEl = $('needsCard');
    var planCardEl = $('planCard');
    var needsCardRect = rect(needsCardEl);
    var planCardRect = rect(planCardEl);
    if (splitRowEl) planCheck.splitH = Math.round(splitRowEl.getBoundingClientRect().height);
    if (needsCardRect) planCheck.needsH = Math.round(needsCardRect.height);
    if (planCardRect) planCheck.planH = Math.round(planCardRect.height);
    planCheck.expectedOrient = planCheck.narrow ? 'col' : 'row';
    if (planCheck.orient !== planCheck.expectedOrient) {
      issues.push('分屏朝向不对：窗口宽 ' + (window.innerWidth || 0) + 'px，data-orient=' + planCheck.orient + '（期望 ' + planCheck.expectedOrient + '）');
    }
    if (!planCheck.splitH || planCheck.splitH < 40) issues.push('分屏区高度异常：' + planCheck.splitH + 'px');
    if (!planCheck.planH || planCheck.planH < 24) issues.push('计划卡高度异常：' + planCheck.planH + 'px');
    if (planCheck.narrow) {
      if (needsCardRect && planCardRect && planCardRect.top < needsCardRect.bottom - 1) {
        issues.push('窄屏上下分屏重叠：计划卡 top=' + Math.round(planCardRect.top) + ' < 需求卡 bottom=' + Math.round(needsCardRect.bottom));
      }
      if (planCheck.planH >= planCheck.splitH) issues.push('窄屏计划卡占满整个分屏区：' + planCheck.planH + ' / ' + planCheck.splitH);
    } else {
      if (needsCardRect && planCardRect) {
        if (Math.abs(needsCardRect.top - planCardRect.top) > 1) issues.push('横向分屏两卡没有对齐：top ' + Math.round(needsCardRect.top) + ' vs ' + Math.round(planCardRect.top));
        if (planCardRect.left < needsCardRect.right - 1) issues.push('横向分屏两卡重叠');
        if (Math.abs(needsCardRect.height - planCardRect.height) > 1) issues.push('横向分屏两卡不等高：' + Math.round(needsCardRect.height) + ' vs ' + Math.round(planCardRect.height));
      }
    }
    var planListEl = $('planList');
    if (planListEl) {
      planCheck.overflowX = Math.max(0, (planListEl.scrollWidth || 0) - (planListEl.clientWidth || 0));
      if (planCheck.overflowX > 1) issues.push('计划图区横向溢出 ' + planCheck.overflowX + 'px');
    }
    if (planCheck.files > 0 && planCheck.tiles !== planCheck.files) {
      issues.push('计划图数量不一致：状态 ' + planCheck.files + ' 张，实际渲染 ' + planCheck.tiles + ' 张');
    }
    if (planCheck.files > 0 && planCheck.tiles === 0) issues.push('有计划图却没有渲染缩略图');

    state.selfcheck = {
      ok: issues.length === 0,
      issues: issues,
      warnings: warnings,
      version: PANEL_VERSION,
      transport: state.transport || '',
      channel: state.channel || '',
      lastAttempt: state.lastAttempt
        ? { ok: state.lastAttempt.ok, ageMs: Date.now() - state.lastAttempt.at, ms: state.lastAttempt.ms || 0, kind: state.lastAttempt.kind, transport: state.lastAttempt.transport, host: state.lastAttempt.host, port: state.lastAttempt.port }
        : null,
      fileBridge: { dir: state.fileDirPath || '', error: state.fileDirError || '' },
      bridge: { host: state.host, port: state.port, base: bridgeBase() },
      theme: state.theme,
      mode: useMock ? 'mock' : 'live',
      view: state.view,
      viewRange: state.viewRange || null,
      viewFilter: viewFilter,
      settings: settingsCheck,
      plan: planCheck,
      bridgeVersion: state.bridgeVersion,
      statusText: statusText,
      tokens: tokens,
      contrast: contrast,
      layout: layout,
      counts: counts,
      typography: {
        minButtonHeight: minBtn == null ? null : Math.round(minBtn * 10) / 10,
        minFontSize: minFont
      },
      hud: hudSnapshot(),
      compat: compat,
      thumb: (function () {
        var box = $('docThumb');
        var img = $('thumbImg');
        var note = $('thumbNote');
        return {
          visible: !!(box && box.getBoundingClientRect().height > 0),
          imgVisible: !!(img && img.style.display !== 'none' && img.getAttribute('src')),
          srcLen: img && img.getAttribute('src') ? img.getAttribute('src').length : 0,
          note: note ? note.textContent : ''
        };
      })(),
      idle: window.__qtnaIdle
        ? { done: window.__qtnaIdle.done, count: window.__qtnaIdle.count, elapsedMs: window.__qtnaIdle.elapsedMs }
        : null,
      generatedAt: new Date().toISOString()
    };

    var pre = $('selfcheck');
    if (pre) pre.textContent = JSON.stringify(state.selfcheck, null, 2);
    return state.selfcheck;
  }

  /* ================= 设置浮层（0.1.7） =================
   * 右上「设置」→ 改桌面端地址/端口、通道模式、主题、刷新间隔；
   * 「测试连接」只读探测、不改 state.channel/lastAttempt，失败自动把输入框恢复原值；
   * 保存写 localStorage 并立即生效，不需要重启 PS。
   */

  var CHAN_BTN_IDS = { auto: 'chanAuto', file: 'chanFile', http: 'chanHttp' };
  var THEME_BTN_IDS = { light: 'themeLight', dark: 'themeDark', auto: 'themeAuto' };
  var RATE_BTN_IDS = { '200': 'rate200', '500': 'rate500', '1000': 'rate1000' };

  function formState() {
    if (!state.form) {
      state.form = {
        host: state.settings.host,
        port: state.settings.port,
        channel: state.settings.channel,
        theme: state.settings.theme,
        refreshMs: state.settings.refreshMs
      };
    }
    return state.form;
  }

  function validateEndpoint(host, port) {
    if (!normHost(host)) return '主机名不合法：只能填字母、数字、点、短横线（如 127.0.0.1）';
    if (!port) return '端口不合法：只支持 17321–17329';
    return '';
  }

  function fileBridgeDisplay() {
    if (state.fileDirPath) return state.fileDirPath;
    if (useMock) return '%LOCALAPPDATA%\\QTNA\\bridge';
    if (state.fileDirError) return '不可用（' + String(state.fileDirError).slice(0, 48) + '）';
    return '正在解析…';
  }

  function refreshFileDirDisplay() {
    var el = $('setFileDir');
    if (!el) return;
    var text = fileBridgeDisplay();
    if (el.value !== text) el.value = text;
    var hint = $('fileDirHint');
    if (hint) {
      var tip = state.fileDirError && !state.fileDirPath
        ? '文件桥不可用：' + state.fileDirError
        : '真机上是桌面端与面板共用的桥目录（只读，可复制）';
      if (hint.textContent !== tip) hint.textContent = tip;
    }
  }

  function renderSettingsChrome() {
    var f = formState();
    var chans = ['auto', 'file', 'http'];
    var themes = ['light', 'dark', 'auto'];
    var rates = ['200', '500', '1000'];
    var i;
    var b;
    for (i = 0; i < chans.length; i++) {
      b = $(CHAN_BTN_IDS[chans[i]]);
      if (b) b.setAttribute('aria-pressed', f.channel === chans[i] ? 'true' : 'false');
    }
    for (i = 0; i < themes.length; i++) {
      b = $(THEME_BTN_IDS[themes[i]]);
      if (b) b.setAttribute('aria-pressed', f.theme === themes[i] ? 'true' : 'false');
    }
    for (i = 0; i < rates.length; i++) {
      b = $(RATE_BTN_IDS[rates[i]]);
      if (b) b.setAttribute('aria-pressed', String(f.refreshMs) === rates[i] ? 'true' : 'false');
    }
  }

  function showTestResult(kind, text) {
    state.testResult = { kind: kind || '', text: text || '' };
    if (!state.settingsOn) return;
    var el = $('testConnResult');
    if (!el) return;
    var cls = 'setresult' + (kind === 'ok' ? ' is-ok' : kind === 'error' ? ' is-error' : '');
    if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
    if (el.textContent !== text) el.textContent = text;
    try {
      el.title = text;
    } catch (e) {}
  }

  function setAdvText(id, text) {
    var el = $(id);
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
  }

  function trialLabel(name) {
    return name === 'uxp' ? 'uxp.network' : name;
  }

  /* 三种请求各自一行：成功写正常+耗时；被 UXP 拦下的统一写成已知限制，不再用「失败」误导 */
  function trialLine(name, rec) {
    var label = trialLabel(name) + '：';
    if (!rec) return label + '未测（点「测试连接」）';
    if (rec.ok) return label + '正常（' + rec.ms + 'ms）';
    var raw = String((rec.errorName || '') + ' ' + (rec.errorMessage || ''));
    if (/NetworkError|network error|failed to fetch|Permission|not permitted|denied|EACCES|Manifest entry/i.test(raw)) {
      return label + 'UXP 8.1.1 已知拒绝本地 http，已改用文件通道';
    }
    return label + '未通过（' + (rec.errorName || '无响应') + '）';
  }

  function renderSettingsAdvanced() {
    if (!state.settingsOn || !state.advOn) return;
    var mode = state.channelMode || 'auto';
    var modeLabel = mode === 'file' ? '仅文件' : mode === 'http' ? '仅 HTTP' : '自动';
    var ch = state.channel;
    var chLabel = ch === 'file' ? '文件桥' : ch === 'http' ? '本地 http' : '未确定';
    var addr = '';
    if (state.lastAttempt && state.lastAttempt.ok) {
      addr = '（' + (state.lastAttempt.host || state.host) + ':' + (state.lastAttempt.port || state.port) + '）';
    }
    setAdvText('advChannel', '当前通道：' + chLabel + ' · 模式：' + modeLabel + addr);

    var lastOk = '最近一次成功响应：—';
    if (state.lastAttempt && state.lastAttempt.ok) {
      var t = new Date(state.lastAttempt.at);
      var ms = typeof state.lastAttempt.ms === 'number' ? state.lastAttempt.ms : 0;
      var tp = state.lastAttempt.transport;
      var tpLabel = tp === 'file' ? '文件桥' : tp === 'mock' ? 'mock' : tp || 'http';
      lastOk = '最近一次成功响应：' + (ms > 0 ? ms + 'ms · ' : '') + tpLabel +
        ' · ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ':' + pad2(t.getSeconds());
    } else if (state.lastAttempt && !state.lastAttempt.ok) {
      lastOk = '最近一次成功响应：还没有（' + connReasonText(state.lastAttempt.kind) + '）';
    }
    setAdvText('advLastOk', lastOk);

    var probe = state.httpProbe && state.httpProbe.length ? state.httpProbe : state.testProbe;
    var byName = {};
    var i;
    for (i = 0; probe && i < probe.length; i++) byName[probe[i].transport] = probe[i];
    setAdvText('advTrialFetch', trialLine('fetch', byName.fetch));
    setAdvText('advTrialXhr', trialLine('xhr', byName.xhr));
    setAdvText('advTrialUxp', trialLine('uxp', byName.uxp));
  }

  function demoHttpProbe() {
    /* 浏览器预览里没有真实 UXP：按真机 8.1.1 的实测结果给「高级信息」一个可信样例 */
    var blocked = { ok: false, status: 0, ms: 0, errorName: 'NetworkError', errorMessage: 'Permission denied' };
    return [
      { transport: 'fetch', ok: blocked.ok, status: 0, ms: 0, errorName: blocked.errorName, errorMessage: blocked.errorMessage },
      { transport: 'xhr', ok: blocked.ok, status: 0, ms: 0, errorName: blocked.errorName, errorMessage: blocked.errorMessage },
      { transport: 'uxp', ok: blocked.ok, status: 0, ms: 0, errorName: blocked.errorName, errorMessage: blocked.errorMessage }
    ];
  }

  function toggleAdvanced() {
    state.advOn = !state.advOn;
    var btn = $('advToggle');
    var box = $('advBox');
    if (btn) btn.setAttribute('aria-expanded', state.advOn ? 'true' : 'false');
    if (state.advOn) {
      if (useMock && !state.httpProbe) state.httpProbe = demoHttpProbe();
      show(box);
      renderSettingsAdvanced();
      if (!useMock && !state.httpProbe) {
        quickHttpProbe().then(renderSettingsAdvanced, renderSettingsAdvanced);
      }
    } else {
      hide(box);
    }
  }

  function fillSettingsForm() {
    var f = formState();
    f.host = state.settings.host;
    f.port = state.settings.port;
    f.channel = state.settings.channel;
    f.theme = state.settings.theme;
    f.refreshMs = state.settings.refreshMs;
    var h = $('setHost');
    if (h) h.value = f.host;
    var p = $('setPort');
    if (p) p.value = String(f.port);
    var saved = $('settingsSaved');
    if (saved) saved.textContent = '修改后点「保存并生效」，无需重启 Photoshop';
    showTestResult('', '尚未测试');
    renderSettingsChrome();
    refreshFileDirDisplay();
    renderSettingsAdvanced();
  }

  function openSettings() {
    var panel = $('settingsPanel');
    if (!panel) return;
    state.settingsOn = true;
    fillSettingsForm();
    show(panel);
    if (!useMock) {
      fileBridgeDir().then(refreshFileDirDisplay, refreshFileDirDisplay);
    }
  }

  function closeSettings() {
    var panel = $('settingsPanel');
    if (panel) hide(panel);
    state.settingsOn = false;
    state.advOn = false;
    state.testProbe = null;
    var btn = $('advToggle');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    hide($('advBox'));
  }

  function shortReason(r) {
    var m = String(r.errorMessage || '');
    if (m.length > 36) m = m.slice(0, 36) + '…';
    return (r.errorName || '未通过') + (m ? '（' + m + '）' : '');
  }

  function testReasonText(results) {
    if (!results || !results.length) return '没有拿到响应';
    var parts = [];
    for (var i = 0; i < results.length; i++) {
      parts.push(trialLabel(results[i].transport) + ' ' + shortReason(results[i]));
    }
    return parts.join('；');
  }

  /* 测试连接：按 fetch→xhr→uxp 直接探 /plugin/ping，成功即止。
     只写 state.testProbe，不碰 state.channel/lastAttempt/attempts，所以当前可用通道不受影响。 */
  function probeEndpoint(host, port) {
    var order = ['fetch', 'xhr', 'uxp'];
    var results = [];
    var url = 'http://' + host + ':' + port + '/plugin/ping';
    function attempt(i) {
      if (i >= order.length) return Promise.resolve(results);
      var ts = Date.now();
      return TRANSPORTS[order[i]](url, 900).then(function (res) {
        var bad = null;
        var version = '';
        try {
          var json = JSON.parse(String(res.text || '').replace(/^\uFEFF/, ''));
          if (!json || json.ok !== true) bad = '返回不是桌面端 ping';
          else version = json.version || '';
        } catch (e) {
          bad = '返回不是 JSON';
        }
        if (res.ok && !bad) {
          results.push({ transport: order[i], ok: true, status: res.status, ms: Date.now() - ts, errorName: '', errorMessage: '', version: version });
          return results;
        }
        var why = bad || ('HTTP ' + res.status);
        results.push({ transport: order[i], ok: false, status: res.status, ms: Date.now() - ts, errorName: 'BadResponse', errorMessage: why });
        return attempt(i + 1);
      }, function (err) {
        results.push({ transport: order[i], ok: false, status: 0, ms: Date.now() - ts, errorName: errName(err), errorMessage: errMsg(err) });
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function testConnection() {
    var f = formState();
    var host = String(($('setHost') || {}).value || '').trim();
    var port = normPort(($('setPort') || {}).value);
    var bad = validateEndpoint(host, port);
    if (bad) {
      showTestResult('error', bad);
      return;
    }
    f.host = host;
    f.port = port;
    showTestResult('', '正在测试 ' + host + ':' + port + ' …');
    probeEndpoint(host, port).then(function (results) {
      state.testProbe = results;
      var hit = null;
      for (var i = 0; i < results.length; i++) {
        if (results[i].ok) {
          hit = results[i];
          break;
        }
      }
      if (hit) {
        showTestResult('ok', '连接成功 · ' + host + ':' + port + ' · ' + trialLabel(hit.transport) + ' · ' + hit.ms + 'ms');
        renderSettingsAdvanced();
        return;
      }
      /* 不通：输入框退回已保存值，避免「以为改坏了」；当前通道仍按原设置工作 */
      var saved = state.settings;
      var hEl = $('setHost');
      var pEl = $('setPort');
      if (hEl) hEl.value = saved.host;
      if (pEl) pEl.value = String(saved.port);
      f.host = saved.host;
      f.port = saved.port;
      showTestResult('error', '未连上 ' + host + ':' + port + ' · ' + testReasonText(results) + '（已恢复 ' + saved.host + ':' + saved.port + '，当前通道不受影响）');
      renderSettingsAdvanced();
    }, function (err) {
      showTestResult('error', '测试出错：' + errMsg(err) + '（已恢复原地址）');
    });
  }

  function saveSettingsFromForm() {
    var f = formState();
    var host = String(($('setHost') || {}).value || '').trim();
    var port = normPort(($('setPort') || {}).value);
    var bad = validateEndpoint(host, port);
    if (bad) {
      showTestResult('error', bad);
      return;
    }
    var next = {
      host: normHost(host),
      port: port,
      channel: f.channel,
      theme: f.theme,
      refreshMs: f.refreshMs
    };
    var addrChanged = next.host !== state.settings.host || next.port !== state.settings.port || next.channel !== state.settings.channel;
    var rateChanged = next.refreshMs !== state.settings.refreshMs;
    saveSettings(next);
    state.channelMode = next.channel;
    state.refreshMs = next.refreshMs;
    state.host = next.host;
    state.port = next.port;
    applyTheme(next.theme);
    renderSettingsChrome();
    if (rateChanged) startTimers();
    if (addrChanged) {
      /* 换地址/通道：清掉上一套地址的成功记录，用新设置重新连一次 */
      state.channel = '';
      state.lastAttempt = null;
      state.conn = 'idle';
      state.connSig = '';
      state.transport = '';
      state.discovery = null;
      state.discoveryPromise = null;
      state.httpProbe = null;
      state.testProbe = null;
      state.diag = null;
      state.diagText = '';
      renderConn();
      refreshAll();
    }
    var saved = $('settingsSaved');
    if (saved) saved.textContent = '已保存并生效，无需重启 Photoshop';
    showNotice({ kind: 'info', text: '设置已保存并生效' });
    renderSettingsAdvanced();
  }

  /* ================= 连接诊断（UXP 本地 http 限制排查） ================= */

  function featureProbe() {
    var out = {};
    try {
      out.globalFetch = typeof fetch;
    } catch (e) {
      out.globalFetch = 'throw';
    }
    try {
      out.xhr = typeof XMLHttpRequest;
    } catch (e) {
      out.xhr = 'throw';
    }
    try {
      var net = require('uxp').network;
      out.uxpNetwork = net && typeof net.fetch === 'function' ? 'function' : net ? 'object(无 fetch)' : 'missing';
    } catch (e) {
      out.uxpNetwork = 'require 失败：' + errMsg(e);
    }
    try {
      out.clipboard = typeof (navigator && navigator.clipboard);
    } catch (e) {
      out.clipboard = 'throw';
    }
    try {
      out.localStorage = typeof localStorage;
    } catch (e) {
      out.localStorage = 'throw';
    }
    return out;
  }

  function readManifestPermissions() {
    var out = { method: '', permissions: null, host: null, version: '', error: '' };
    var lfs = null;
    try {
      lfs = require('uxp').storage.localFileSystem;
    } catch (e) {
      out.error = 'require("uxp").storage 不可用：' + errMsg(e);
      return Promise.resolve(out);
    }
    if (!lfs || typeof lfs.getEntryWithUrl !== 'function') {
      out.error = 'localFileSystem.getEntryWithUrl 不可用';
      return Promise.resolve(out);
    }
    out.method = 'plugin:/manifest.json';
    return lfs.getEntryWithUrl('plugin:/manifest.json').then(function (entry) {
      return entry.read().then(function (text) {
        try {
          var m = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
          out.permissions = m.requiredPermissions || null;
          out.host = m.host || null;
          out.version = m.version || '';
        } catch (e) {
          out.error = 'JSON.parse 失败：' + errMsg(e);
        }
        return out;
      });
    }, function (err) {
      out.error = errMsg(err);
      return out;
    });
  }

  function diagProbe(url) {
    var order = ['fetch', 'xhr', 'uxp'];
    var tasks = order.map(function (name) {
      var ts = Date.now();
      return TRANSPORTS[name](url, 2500).then(function (r) {
        return { transport: name, ok: true, status: r.status, ms: Date.now() - ts, body: String(r.text || '').slice(0, 500), errorName: '', errorMessage: '' };
      }, function (err) {
        return { transport: name, ok: false, status: 0, ms: Date.now() - ts, body: '', errorName: errName(err), errorMessage: errMsg(err) };
      });
    });
    return Promise.all(tasks);
  }

  function runDiagnostics() {
    var host = state.host || '127.0.0.1';
    var port = state.port || BRIDGE_PORTS[0];
    var pingUrl = bridgeBase() + '/plugin/ping';
    var env = { ua: '', uxp: '', ps: '', features: featureProbe() };
    try {
      env.ua = (navigator && navigator.userAgent) || '';
    } catch (e) {}
    try {
      var v = require('uxp').versions || {};
      env.uxp = v.uxp || '';
      env.ps = v.host || '';
    } catch (e) {
      env.uxp = 'require("uxp").versions 不可用：' + errMsg(e);
    }
    return readManifestPermissions().then(function (perm) {
      return diagProbe(pingUrl).then(function (probes) {
        var diag = {
          at: new Date().toISOString(),
          version: PANEL_VERSION,
          status: state.conn,
          statusText: $('statusText') ? $('statusText').textContent : '',
          bridge: { base: bridgeBase(), host: host, port: port, transport: state.transport || '', bridgeVersion: state.bridgeVersion || '' },
          discovery: (state.discovery || []).slice(-20),
          probes: probes,
          manifest: perm,
          env: env,
          channel: state.channel || '',
          fileBridge: { dir: state.fileDirPath || '', error: state.fileDirError || '' },
          attempts: state.attempts.slice(-12)
        };
        state.diag = diag;
        state.diagText = formatDiag(diag);
        return diag;
      });
    });
  }

  function formatDiag(d) {
    var lines = [];
    lines.push('两小只摄影 · Photoshop 面板连接诊断');
    lines.push('面板版本：' + d.version);
    lines.push('时间：' + d.at);
    lines.push('当前状态：' + (d.statusText || d.status));
    lines.push('当前桥：' + d.bridge.base + '（transport=' + (d.bridge.transport || '未确定') + '，桌面端版本=' + (d.bridge.bridgeVersion || '未知') + '）');
    lines.push('当前通道：' + (d.channel === 'file' ? 'file（文件桥）' : d.channel === 'http' ? 'http（本地 127.0.0.1）' : '未确定') +
      (d.fileBridge && d.fileBridge.dir ? '；文件桥目录=' + d.fileBridge.dir : '') +
      (d.fileBridge && d.fileBridge.error ? '；文件桥错误=' + d.fileBridge.error : ''));
    if (d.discovery && d.discovery.length) {
      var okOnes = d.discovery.filter(function (x) {
        return x.ok;
      });
      lines.push('端口发现：尝试 ' + d.discovery.length + ' 个地址，命中 ' + (okOnes.length ? okOnes[0].host + ':' + okOnes[0].port + '（' + okOnes[0].transport + '）' : '无'));
      var fails = d.discovery.filter(function (x) {
        return !x.ok;
      }).slice(0, 6);
      fails.forEach(function (x) {
        lines.push('  ✗ ' + x.host + ':' + x.port + '  ' + (x.httpBlocked ? '[http被拦] ' : '') + (x.errorName || '') + ' ' + (x.errorMessage || ''));
      });
    }
    lines.push('');
    lines.push('① 对 ' + d.bridge.base + '/plugin/ping 的三种请求：');
    (d.probes || []).forEach(function (p) {
      lines.push('  ' + (p.transport === 'uxp' ? 'uxp.network' : p.transport) + '：' + (p.ok ? '正常 status=' + p.status : '未通过 ' + p.errorName + '：' + p.errorMessage) + '（' + p.ms + 'ms）');
      if (p.ok && p.body) lines.push('    返回体：' + p.body.replace(/\s+/g, ' ').slice(0, 300));
    });
    lines.push('');
    lines.push('② manifest 权限读回（' + (d.manifest.method || '不可读') + '）：');
    if (d.manifest.permissions) {
      lines.push('  ' + JSON.stringify(d.manifest.permissions));
      lines.push('  host=' + JSON.stringify(d.manifest.host) + ' version=' + (d.manifest.version || ''));
    } else {
      lines.push('  读取失败：' + (d.manifest.error || '未知原因') + '（不影响面板使用，仅用于确认 network 权限是否生效）');
    }
    lines.push('');
    lines.push('③ 环境：');
    lines.push('  UA：' + (d.env.ua || '未知'));
    lines.push('  UXP：' + (d.env.uxp || '未知') + ' / 宿主：' + (d.env.ps || '未知'));
    var f = d.env.features || {};
    lines.push('  global fetch=' + f.globalFetch + '，XMLHttpRequest=' + f.xhr + '，uxp.network=' + f.uxpNetwork + '，localStorage=' + f.localStorage + '，clipboard=' + f.clipboard);
    lines.push('');
    lines.push('④ 最近请求尝试（transport / 错误名 / 错误信息）：');
    (d.attempts || []).forEach(function (a) {
      lines.push('  ' + a.transport + ' ' + (a.ok ? 'HTTP ' + a.status : (a.errorName || '') + '：' + (a.errorMessage || '')) + '（' + a.ms + 'ms）');
    });
    return lines.join('\n');
  }

  /* 复制诊断：按当前设置的地址现跑一次，把 ① 三路请求 / ② manifest / ③ 环境 / ④ 尝试 复制走 */
  function copyDiagnostics() {
    showNotice({ kind: 'info', text: '正在生成诊断…' });
    runDiagnostics().then(function () {
      copyText(state.diagText, '诊断结果');
    }, function (err) {
      copyText('诊断生成未完成：' + errMsg(err), '诊断结果');
    });
  }

  /* ================= 数据自动刷新（10s；手动刷新降级为兜底） ================= */

  var ORDER_REFRESH_MS = 10000;
  var pollOrdersBusy = false;

  /**
   * 真机问题（2026-12-06）：桌面和 PS 插件都"必须点刷新才更新"。
   * 插件现在面板可见时每 10s 拉一次订单列表；选中单的详情一起刷。
   * 关键约束：数据没变绝不动 DOM（空闲探针要求连续 10s DOM 变更 = 0），
   * renderOrders 只按签名 patch，meta 文本也只在变化时写。
   */
  function mergeOrdersList(prev, next) {
    var byId = {};
    var i;
    for (i = 0; i < (prev || []).length; i++) {
      if (prev[i] && prev[i].id) byId[prev[i].id] = prev[i];
    }
    for (i = 0; i < (next || []).length; i++) {
      var old = byId[next[i].id];
      if (!old) continue;
      var cached = state.detailCache[next[i].id];
      next[i].detail = cached || old.detail;
      next[i].hasDetail = !!(next[i].detail || old.hasDetail);
    }
    return next || [];
  }

  function pollSelectedDetail() {
    var id = state.selectedId;
    if (!id || !state.orders.length) return Promise.resolve();
    if (state.detailLoading && state.detailLoading[id]) return Promise.resolve();
    return fetchDetail(id).then(function (detail) {
      if (!detail || state.selectedId !== id) return;
      state.detailCache[id] = detail;
      mergeDetailIntoList(detail);
      renderOrders();
      renderNeeds();
      renderDoc();
      applyDocMatch();
    }, function () {});
  }

  function pollOrders() {
    if (pollOrdersBusy) return;
    if (document.visibilityState !== 'visible') return;
    if (!useMock && !(state.lastAttempt && state.lastAttempt.ok)) return; /* 还没探通桥：首屏交给 refreshAll，别刷无意义请求 */
    /* mock 默认数据是静态的：没有验收钩子时不轮询，免得空闲探针被无意义唤醒 */
    if (useMock && typeof window.__qtnaMockPatchOrders !== 'function') return;
    if (!state.orders.length && !useMock) return;
    pollOrdersBusy = true;
    fetchOrders().then(function (orders) {
      pollOrdersBusy = false;
      if (!orders) return;
      var merged = mergeOrdersList(state.orders, orders);
      if (JSON.stringify(merged) === JSON.stringify(state.orders)) {
        /* 列表没变化：只把连接状态修回 online，绝不重渲染 */
        if (state.conn !== 'online' && !state.error) {
          state.conn = 'online';
          renderConn();
        }
        pollSelectedDetail();
        return;
      }
      state.orders = merged;
      state.loading = false;
      state.error = null;
      state.conn = 'online';
      renderOrders();
      renderNeeds();
      renderDoc();
      applyDocMatch();
      var countsSig = state.orders.length + '|' + (state.needsCount || 0) + '|' + state.view + '|' + (state.date || '') + '|' + (state.selectedId || '');
      if (state.layoutCounts !== countsSig) {
        state.layoutCounts = countsSig;
        applyLayout('data:counts');
      }
      pollSelectedDetail();
    }, function () {
      pollOrdersBusy = false;
      /* 网络抖动不弹错误条：报错 UI 只在 refreshAll / 手动刷新时出现 */
    });
  }

  /* ================= 轮询节律（可见性暂停 + 空闲探针） ================= */

  var timers = { doc: 0, conn: 0, data: 0 };

  function startTimers() {
    stopTimers();
    timers.doc = setInterval(pollDocument, state.refreshMs || REFRESH_MS_DEFAULT);
    timers.conn = setInterval(pollConn, POLL_CONN_MS);
    timers.data = setInterval(pollOrders, ORDER_REFRESH_MS);
  }

  function stopTimers() {
    if (timers.doc) {
      clearInterval(timers.doc);
      timers.doc = 0;
    }
    if (timers.conn) {
      clearInterval(timers.conn);
      timers.conn = 0;
    }
    if (timers.data) {
      clearInterval(timers.data);
      timers.data = 0;
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      stopTimers();
      return;
    }
    /* 面板重新可见：立刻补一次（文档、连接、订单数据），再恢复节律 */
    pollDocument();
    pollConn();
    pollOrders();
    startTimers();
  }

  /* 验证「连续 10 秒无操作 DOM 变更 = 0」：mock 下由 screenshots 读取 window.__qtnaIdle */
  function startIdleProbe() {
    if (!useMock || typeof MutationObserver === 'undefined') return;
    var probe = { startedAt: 0, count: 0, elapsedMs: 0, done: false };
    window.__qtnaIdle = probe;
    window.__qtnaHud = hudSnapshot;
    setTimeout(function () {
      probe.startedAt = Date.now();
      var observer = new MutationObserver(function (list) {
        probe.count += list.length;
      });
      observer.observe($('app') || document.body, { childList: true, subtree: true, attributes: true, characterData: true });
      setTimeout(function () {
        observer.disconnect();
        probe.elapsedMs = Date.now() - probe.startedAt;
        probe.done = true;
        probe.count = probe.count;
        runSelfCheck();
      }, 10000);
    }, 3600);
  }

  /* ================= 启动 ================= */

  function boot() {
    applyTheme(loadTheme());
    bindEvents();
    renderSegments();
    renderDoc();
    renderConn();
    renderOrders();
    renderNeeds();
    renderNotice();

    applyLayout('boot');
    pollDocument();
    refreshAll();
    startTimers();
    document.addEventListener('visibilitychange', onVisibilityChange);

    startHudObservers();

    if (useMock) {
      /* 截图脚本切换视图后需要重新生成自检 JSON（真机不暴露任何东西） */
      window.__qtnaSelfCheck = runSelfCheck;
      setTimeout(runSelfCheck, 1200);
      setTimeout(runSelfCheck, 2400);
      setTimeout(runSelfCheck, 3400);
      startIdleProbe();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
