/* 两小只摄影 · Photoshop UXP 面板主逻辑
 * 原生 JS，无构建链。数据源：本机桌面端桥 http://127.0.0.1:17321
 *   列表 GET /plugin/orders?...   桥强制返回行协议（TAB 分隔，首行 qtna-lines）
 *   详情 GET /plugin/orders/:id   返回 JSON 紧凑包 {data:{order,files,selections,messages}}
 * 浏览器预览：index.html?mock=1（内置假数据）&theme=light|dark
 */
(function () {
  'use strict';

  var BRIDGE = 'http://127.0.0.1:17321';
  var THEME_KEY = 'qtna.ps.theme';
  var POLL_MS = 1500;
  var NEEDS_LIMIT = 20;
  var WARM_LIMIT = 12;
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
    docMatchOrder: null,
    docMatchDone: false,
    conn: 'idle',
    bridgeVersion: '',
    loading: true,
    error: null,
    notice: null,
    noticeTimer: null,
    seq: 0,
    selfcheck: null
  };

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

  /* ================= 主题 ================= */

  function loadTheme() {
    if (params.theme === 'dark' || params.theme === 'light') return params.theme;
    try {
      var v = localStorage.getItem(THEME_KEY);
      if (v === 'dark' || v === 'light') return v;
    } catch (e) {}
    return 'light'; /* 用户偏好：默认浅色，白色面板在深色 PS 里更突出客户需求 */
  }

  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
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

  function bridgeGet(path, timeoutMs) {
    var url = BRIDGE + path;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new BridgeError('timeout', '桌面端响应超时'));
      }, timeoutMs || 6000);
      function finish(fn, arg) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(arg);
      }
      try {
        fetch(url, { method: 'GET', headers: { Accept: 'application/json' } }).then(function (res) {
          res.text().then(function (text) {
            finish(resolve, { status: res.status, ok: res.ok, text: text });
          }, function () {
            finish(reject, new BridgeError('bad_response', '读取返回内容失败'));
          });
        }, function (err) {
          finish(reject, new BridgeError('desktop_off', (err && err.message) || '无法连接桌面端'));
        });
      } catch (err) {
        finish(reject, new BridgeError('desktop_off', (err && err.message) || '无法连接桌面端'));
      }
    });
  }

  function classifyStatus(status) {
    if (status === 401) return 'not_logged_in';
    if (status === 403) return 'forbidden';
    if (status === 502 || status === 503) return 'backend_unreachable';
    if (status === 404) return 'bad_response';
    return 'http_' + status;
  }

  function errorCopy(kind) {
    if (kind === 'desktop_off') {
      return { kind: kind, text: '桌面端没开', hint: '打开「两小只摄影」桌面端后点刷新，面板不会自己启动它。' };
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

  function pingBridge() {
    if (useMock) return Promise.resolve({ ok: true, version: 'mock' });
    return bridgeGet('/plugin/ping', 3000).then(function (res) {
      if (!res.ok) return {};
      try {
        var json = JSON.parse(res.text);
        return json && json.ok ? json : {};
      } catch (e) {
        return {};
      }
    });
  }

  function fetchOrders() {
    var q;
    if (state.view === 'date') {
      q = 'date=' + encodeURIComponent(state.date);
    } else {
      q = 'filter=' + encodeURIComponent(state.view === 'recent7' ? 'recent7' : state.view) + '&limit=40';
    }
    if (useMock) {
      return delay(150).then(function () {
        return mockOrderList(state.view, state.date);
      });
    }
    return bridgeGet('/plugin/orders?' + q + '&format=lines', 8000).then(function (res) {
      if (!res.ok) throw new BridgeError(classifyStatus(res.status), 'orders ' + res.status);
      var text = String(res.text || '').replace(/^\uFEFF/, '').trim();
      if (text.charAt(0) === '{') return normalizeOrderListJson(JSON.parse(text));
      var parsed = parseLines(text);
      if (!parsed) throw new BridgeError('bad_response', '订单列表行协议无法解析');
      return parsed.orders;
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

  function normalizePicked(obj) {
    var picked = null;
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
      return { name: 'DSC_4821.JPG', width: 6000, height: 4000, resolution: 300 };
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
        resolution: num(d.resolution)
      };
    } catch (e) {
      return null;
    }
  }

  function pollDocument() {
    var doc = readActiveDocument();
    var key = doc && doc.name ? doc.name + '|' + doc.width + '|' + doc.height + '|' + doc.resolution : '';
    var changed = key !== state.docKey;
    state.doc = doc;
    state.docKey = key;
    if (!changed) return;
    state.docMatchOrder = null;
    state.docMatchDone = false;
    state.autoSelected = false;
    renderDoc();
    if (doc && doc.name) {
      applyDocMatch();
      if (!state.docMatchOrder) warmDetails();
    }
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

  /* ================= 渲染：连接状态 / 底部状态行 ================= */

  function renderConn() {
    var dotCls = 'dot dot-idle';
    var text = '正在连接桌面端…';
    if (state.conn === 'ok') {
      dotCls = 'dot dot-ok';
      text = '已连接 127.0.0.1:17321';
    } else if (state.conn === 'off') {
      dotCls = 'dot dot-danger';
      text = '桌面端没开';
    } else if (state.conn === 'unauth') {
      dotCls = 'dot dot-warn';
      text = '桌面端还没登录';
    } else if (state.conn === 'error') {
      dotCls = 'dot dot-danger';
      text = '桌面端连接异常';
    }
    var cd = $('connDot');
    var sd = $('statusDot');
    if (cd) cd.setAttribute('class', dotCls + ' conn');
    if (sd) sd.setAttribute('class', dotCls);
    var st = $('statusText');
    if (st) st.textContent = text;
  }

  /* ================= 渲染：当前文档卡 ================= */

  function renderDoc() {
    var nameEl = $('docName');
    var dimEl = $('docDim');
    var metaEl = $('docMeta');
    var matchEl = $('docMatch');
    if (!nameEl || !dimEl || !metaEl || !matchEl) return;
    var doc = state.doc;
    if (!doc || !doc.name) {
      nameEl.setAttribute('class', 'docname is-empty');
      nameEl.textContent = '未打开文档';
      dimEl.textContent = '在 Photoshop 里打开要修的图，这里会自动显示它属于哪一单。';
      metaEl.textContent = '无活动文档';
      hide(matchEl);
      return;
    }
    nameEl.setAttribute('class', 'docname');
    nameEl.textContent = doc.name;
    var w = num(doc.width);
    var h = num(doc.height);
    var res = num(doc.resolution);
    var dim = [];
    if (w && h) dim.push(Math.round(w) + ' × ' + Math.round(h) + ' px');
    if (res) dim.push(Math.round(res) + ' ppi');
    dimEl.textContent = dim.length ? dim.join(' · ') : '尺寸信息不可用';

    var match = state.docMatchOrder;
    show(matchEl);
    if (match) {
      metaEl.textContent = '已匹配';
      matchEl.innerHTML =
        '<div class="matchmain"><span class="dot dot-ok"></span><span class="matchtext">' +
        esc(match.customer || '未填客户') + ' · ' + esc(match.packageName || '未填套系') +
        '</span><button class="btn btn-ghost btn-sm matchcopy" type="button" data-copy="' + esc(match.orderNo) +
        '" title="复制单号 ' + esc(match.orderNo) + '">复制单号</button></div>' +
        '<div class="matchsub">' + esc(fmtOrderTime(match)) + ' · ' + esc(match.statusLabel || '状态未知') +
        ' · ' + esc(match.orderNo) + '</div>';
      return;
    }
    metaEl.textContent = state.docMatchDone ? '未匹配' : '匹配中';
    matchEl.innerHTML = '<div class="matchhint">' +
      (state.docMatchDone
        ? '没匹配到订单：这张图的文件名和今天这些订单的交付文件都不一致。'
        : '正在用文件名比对订单里的交付文件…') +
      '</div>';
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

  function renderMessage(m, order) {
    var isCustomer = m.sender === 'customer';
    var cls = isCustomer ? 'msg msg-customer' : 'msg msg-studio';
    var who;
    if (isCustomer) {
      who = order && order.customer ? '客户 · ' + order.customer : '客户';
    } else {
      who = '工作室';
    }
    return '<div class="' + cls + '">' +
      '<div class="msghead"><span class="msgsender">' + esc(who) + '</span>' +
      '<span class="msgtime">' + esc(fmtTime(m.createdAt)) + '</span></div>' +
      '<div class="msgbody">' + esc(m.body) + '</div></div>';
  }

  function emptyBlock(title, desc) {
    return '<div class="pending"><div class="emptytitle">' + esc(title) + '</div>' +
      '<div class="emptydesc">' + esc(desc) + '</div></div>';
  }

  function needsErrorBlock(text) {
    return '<div class="pending"><div class="emptytitle">客户需求读不出来</div>' +
      '<div class="emptydesc">' + esc(text) + ' 点右上角刷新再试。</div></div>';
  }

  function renderNeeds() {
    var box = $('needsList');
    var metaEl = $('needsMeta');
    if (!box || !metaEl) return;
    var data = collectNeeds();

    if (data.mode === 'order') {
      var o = data.order;
      metaEl.textContent = o.customer ? (data.total + ' 条 · ' + o.customer) : data.total + ' 条';
      if (data.error) {
        box.innerHTML = needsErrorBlock(data.error);
        return;
      }
      if (data.loading) {
        box.innerHTML = '<div class="loading">正在读取这一单的客户需求…</div>';
        return;
      }
      if (!data.messages.length) {
        box.innerHTML = emptyBlock('这一单还没有客户留言', '客户下单时写的备注、选片意见都会出现在这里。');
        return;
      }
      var html = '';
      for (var i = 0; i < data.messages.length; i++) {
        html += renderMessage(data.messages[i], o);
      }
      box.innerHTML = html;
      if (box.scrollHeight) box.scrollTop = box.scrollHeight;
      return;
    }

    if (data.items.length) {
      metaEl.textContent = '最近 ' + data.items.length + ' 条';
      var out = '';
      for (var k = 0; k < data.items.length; k++) {
        out += renderMessage(data.items[k].m, data.items[k].order);
      }
      box.innerHTML = out;
      if (box.scrollHeight) box.scrollTop = box.scrollHeight;
      return;
    }

    metaEl.textContent = '—';
    if (state.loading || data.pending) {
      box.innerHTML = '<div class="loading">正在读取客户需求…</div>';
      return;
    }
    if (state.error) {
      box.innerHTML = emptyBlock('客户需求暂时读不到', '桌面端连上之后，客户的留言会自动出现在这里。');
      return;
    }
    if (!state.orders.length) {
      box.innerHTML = emptyBlock(emptyTitleForView(), emptyDescForView());
      return;
    }
    box.innerHTML = emptyBlock('这些订单还没有客户留言', '客户在桌面端写的选片、修图意见会同步到这里；也可以点下面的订单看详情。');
  }

  /* ================= 渲染：订单列表 ================= */

  function emptyTitleForView() {
    if (state.view === 'today') return '今天没有订单';
    if (state.view === 'recent7') return '近 7 天没有订单';
    if (state.view === 'date') return '这一天没有订单';
    return '还没有订单';
  }

  function emptyDescForView() {
    if (state.view === 'today') return '换个时间范围看看，或者等今天的新订单进来。';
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

  function renderBadge(o) {
    return '<span class="badge"><span class="dot dot-' + toneOfOrder(o) + '"></span>' +
      esc(o.statusLabel || '待确认') + '</span>';
  }

  function renderOrderDetail(o) {
    var detail = state.detailCache[o.id];
    if (!detail) {
      if (state.detailError[o.id]) {
        return '<div class="orderdetail"><div class="pending">文件读不出来：' + esc(state.detailError[o.id]) + '</div></div>';
      }
      return '<div class="orderdetail"><div class="pending">正在读取文件…</div></div>';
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
    var rows = '';
    for (i = 0; i < files.length; i++) {
      var picked = !!pickedMap[normalizeFileName(files[i].fsName)];
      rows += '<li class="file' + (picked ? ' is-picked' : '') + '">' +
        '<span class="fname">' + esc(files[i].fsName) + '</span>' +
        (picked ? '<span class="ftag">已选</span>' : '') + '</li>';
    }
    if (!rows) {
      rows = '<li class="file"><span class="fname">这一单还没有交付文件</span></li>';
    }
    return '<div class="orderdetail">' +
      '<div class="detailhead">文件清单</div>' +
      '<ul class="filelist">' + rows + '</ul></div>';
  }

  function renderOrders() {
    var list = $('orderList');
    var metaEl = $('ordersMeta');
    if (!list || !metaEl) return;

    if (state.error) {
      metaEl.textContent = '—';
      list.innerHTML = '<div class="pending"><div class="emptytitle">读不到订单</div>' +
        '<div class="emptydesc">' + esc(state.error.hint) + '</div>' +
        '<button class="btn btn-sm" type="button" data-retry="1">重试</button></div>';
      return;
    }
    if (state.loading && !state.orders.length) {
      metaEl.textContent = '—';
      list.innerHTML = '<div class="loading">正在读取订单…</div>';
      return;
    }
    if (!state.orders.length) {
      metaEl.textContent = '0 单';
      list.innerHTML = emptyBlock(emptyTitleForView(), emptyDescForView());
      return;
    }
    metaEl.textContent = state.orders.length + ' 单';
    var html = '';
    for (var i = 0; i < state.orders.length; i++) {
      var o = state.orders[i];
      var active = state.selectedId === o.id;
      var detail = state.detailCache[o.id];
      var metaText = detail ? '文件 ' + detail.files.length + ' · 已选 ' + detail.picked.length : '';
      html += '<div class="orderitem' + (active ? ' is-active' : '') + '" data-id="' + esc(o.id) + '">' +
        '<button class="order" type="button" data-act="toggle" aria-expanded="' + (active ? 'true' : 'false') + '">' +
        '<div class="ordertop"><span class="ordertime">' + esc(fmtOrderTime(o)) + '</span>' +
        '<span class="ordercustomer">' + esc(o.customer || '未填客户') + '</span>' +
        renderBadge(o) + '</div>' +
        '<div class="orderbottom"><span class="orderpkg">' + esc(o.packageName || '未填套系') + '</span>' +
        '<span class="ordermeta">' + esc(metaText) + '</span></div>' +
        '</button>' +
        (active ? renderOrderDetail(o) : '') +
        '</div>';
    }
    list.innerHTML = html;
  }

  /* ================= 渲染：提示条 / 全部 ================= */

  function renderNotice() {
    var el = $('notice');
    if (!el) return;
    var msg = state.notice || state.error;
    if (!msg) {
      hide(el);
      return;
    }
    var isError = msg === state.error ? true : msg.kind === 'error';
    el.setAttribute('class', isError ? 'notice is-error' : 'notice');
    var text = msg.text;
    if (msg === state.error && msg.hint) text = msg.text + ' · ' + msg.hint;
    el.textContent = text;
    show(el);
  }

  function renderAll() {
    renderConn();
    renderDoc();
    renderNeeds();
    renderOrders();
    renderNotice();
    renderSegments();
  }

  function renderSegments() {
    var views = ['today', 'all', 'recent7', 'date'];
    for (var i = 0; i < views.length; i++) {
      var btn = $('seg' + views[i].charAt(0).toUpperCase() + views[i].slice(1));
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
      state.conn = 'ok';
      state.bridgeVersion = (ping && ping.version) || '';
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
      warmDetails();
    }, function (err) {
      if (seq !== state.seq) return;
      state.loading = false;
      var kind = err instanceof BridgeError ? err.kind : 'unknown';
      state.conn = kind === 'desktop_off' ? 'off' : kind === 'not_logged_in' ? 'unauth' : 'error';
      state.error = errorCopy(kind);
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
        var btn = $('seg' + view.charAt(0).toUpperCase() + view.slice(1));
        if (!btn) return;
        btn.addEventListener('click', function () {
          selectView(view);
        });
      })(segs[i]);
    }

    var themeBtn = $('themeBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        applyTheme(state.theme === 'light' ? 'dark' : 'light');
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
  }

  function selectView(view) {
    if (view === 'date') {
      state.view = 'date';
      renderSegments();
      var input = $('dateInput');
      if (input) {
        if (!input.value) input.value = state.date || todayStr();
        try {
          input.focus();
        } catch (e) {}
      }
      if (isValidDate(state.date)) {
        state.loading = true;
        state.error = null;
        state.orders = [];
        state.selectedId = null;
        state.docMatchOrder = null;
        state.docMatchDone = false;
        renderAll();
        refreshAll();
      }
      return;
    }
    if (state.view === view && state.orders.length && !state.error) return;
    state.view = view;
    state.date = todayStr();
    renderSegments();
    refreshAll();
  }

  function queryDate() {
    var input = $('dateInput');
    var v = input ? String(input.value || '').trim() : '';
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
  function copyText(text) {
    if (!text) return;
    var done = function () {
      showNotice({ kind: 'info', text: '已复制单号 ' + text });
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
    bridgeGet('/plugin/open?path=' + encodeURIComponent(APP_DIR), 4000).then(function (res) {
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
    if (view === 'today') {
      return all.filter(function (o) {
        return o.scheduledDate === '2026-12-05';
      });
    }
    if (view === 'recent7') {
      return all;
    }
    if (view === 'date') {
      return all.filter(function (o) {
        return o.scheduledDate === date;
      });
    }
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

  var MOCK_ORDERS = [
    {
      id: 'mock-1', orderNo: 'ORD202612031945590636', customer: '周亦然', status: 'copying', statusLabel: '待拷贝',
      packageName: '单人正片', scheduledDate: '2026-12-05', slotRange: '13:00-15:00', photographer: '轻林'
    },
    {
      id: 'mock-2', orderNo: 'ORD202612041022331207', customer: '林小满', status: 'selecting', statusLabel: '选片中',
      packageName: '亲子写真', scheduledDate: '2026-12-05', slotRange: '15:30-17:00', photographer: '轻林'
    },
    {
      id: 'mock-3', orderNo: 'ORD202612041630040881', customer: '苏念与陈屿', status: 'retouch_review', statusLabel: '修图确认',
      packageName: '双人婚纱', scheduledDate: '2026-12-05', slotRange: '09:00-11:00', photographer: '阿遥'
    },
    {
      id: 'mock-4', orderNo: 'ORD202612021830550412', customer: '顾清和', status: 'delivered', statusLabel: '已交付',
      packageName: '闺蜜写真', scheduledDate: '2026-12-04', slotRange: '10:00-12:00', photographer: '阿遥'
    },
    {
      id: 'mock-5', orderNo: 'ORD202612011015330219', customer: '程屿安', status: 'waiting_shoot', statusLabel: '待拍摄',
      packageName: '证件照', scheduledDate: '2026-12-03', slotRange: '14:00-14:40', photographer: '轻林'
    },
    {
      id: 'mock-6', orderNo: 'ORD202611301430221508', customer: '沈知夏', status: 'copied', statusLabel: '已拷贝',
      packageName: '情侣写真', scheduledDate: '2026-12-02', slotRange: '11:00-13:00', photographer: '阿遥'
    },
    {
      id: 'mock-7', orderNo: 'ORD202611290905110763', customer: '许星野', status: 'cancelled', statusLabel: '已取消',
      packageName: '宠物写真', scheduledDate: '2026-11-29', slotRange: '16:00-17:00', photographer: '轻林'
    },
    {
      id: 'mock-8', orderNo: 'ORD202611280920440915', customer: '周予安一家', status: 'delivered', statusLabel: '已交付',
      packageName: '全家福', scheduledDate: '2026-11-28', slotRange: '09:30-11:30', photographer: '阿遥'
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
    var root = document.documentElement;
    var cs = null;
    try {
      cs = getComputedStyle(root);
    } catch (e) {}

    var tokenNames = ['bg', 'surface', 'surface-2', 'line', 'ink', 'ink-2', 'ink-3', 'primary', 'primary-ink', 'primary-soft', 'secondary', 'ok', 'warn', 'danger'];
    var tokens = {};
    for (var i = 0; i < tokenNames.length; i++) {
      if (!cs) break;
      tokens[tokenNames[i]] = String(cs.getPropertyValue('--' + tokenNames[i]) || '').trim();
    }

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
      if (needsEl.clientHeight < 40) issues.push('需求区可视高度不足 ' + needsEl.clientHeight + 'px');
    }
    if (orderEl) {
      layout.orders = {
        scrollWidth: orderEl.scrollWidth || 0,
        clientWidth: orderEl.clientWidth || 0,
        scrollHeight: orderEl.scrollHeight || 0,
        clientHeight: orderEl.clientHeight || 0
      };
      if (orderEl.scrollWidth > orderEl.clientWidth + 1) issues.push('订单区横向溢出');
    }
    var cards = ['docCard', 'needsCard', 'ordersCard'];
    var maxBottom = 0;
    for (var q = 0; q < cards.length; q++) {
      var cr = rect($(cards[q]));
      if (cr) maxBottom = Math.max(maxBottom, cr.bottom);
    }
    if (mainRect && maxBottom && maxBottom > mainRect.bottom + 1) {
      issues.push('卡片被裁切：bottom=' + Math.round(maxBottom) + ' > main.bottom=' + Math.round(mainRect.bottom));
    }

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

    var fontSel = '.brandname,.brandsub,.cardtitle,.cardmeta,.seg,.docname,.docdim,.matchtext,.matchsub,.matchhint,.msgsender,.msgtime,.msgbody,.ordertime,.ordercustomer,.orderpkg,.ordermeta,.detailhead,.fname,.ftag,.statustext,.btn,.badge,.emptytitle,.emptydesc,.notice,.loading';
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
    if (state.conn === 'ok' && statusText.indexOf('已连接 127.0.0.1:17321') !== 0) {
      issues.push('底部状态行文案不对：' + statusText);
    }

    state.selfcheck = {
      ok: issues.length === 0,
      issues: issues,
      warnings: warnings,
      theme: state.theme,
      mode: useMock ? 'mock' : 'live',
      view: state.view,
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
      generatedAt: new Date().toISOString()
    };

    var pre = $('selfcheck');
    if (pre) pre.textContent = JSON.stringify(state.selfcheck, null, 2);
    return state.selfcheck;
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

    pollDocument();
    refreshAll();

    setInterval(pollDocument, POLL_MS);

    if (useMock) {
      setTimeout(runSelfCheck, 1200);
      setTimeout(runSelfCheck, 2400);
      setTimeout(runSelfCheck, 3400);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
