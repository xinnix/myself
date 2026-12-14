/* 如故 · 服装连锁全流程演示 —— 页面逻辑
   外壳（手机框、步骤条、主讲面板、解说播放器、自动播放、总览）和企微副驾那一组，沿用同一套演示框架的做法；
   副驾面板按如故真实版式重画。其余页面为本演示新写，数据见 data.js。
   画面里的动作都是预写的演示，不调任何接口。 */
(function () {
  'use strict';
  var D = window.DEMO, NARSRC = window.DEMO_NARRATION || { clips: {} };
  var STEPS = D.STEPS, GROUPS = D.GROUPS, P = D.PEOPLE, B = D.BRAND;
  var ST = D.STYLES, CLOTH = D.CLOTH, PO = D.PO, IN = D.INBOUND, TR = D.TRANSFER, OR = D.ORDER, BD = D.BOARD, TRACE = D.TRACE, WX = D.WX;
  var SIZES = D.SIZES, runSum = D.runSum, skuCode = D.skuCode;

  /* ---------- 小工具 ---------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function svg(name, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>'; }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function money(n) { return '¥' + num(n); }
  function runText(run) { return Object.keys(run).map(function (k) { return k + run[k]; }).join('  '); }
  function reduceMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function gm(type, cloth, cls) {
    var c = CLOTH[cloth] || CLOTH.oat;
    return '<svg class="gm' + (cls ? ' ' + cls : '') + '" viewBox="0 0 120 150" aria-hidden="true" style="--c:' + c.fill + ';--cd:' + c.dark + ';--ci:' + c.ink + '"><use href="#g-' + type + '"></use></svg>';
  }
  function gmSC(s, c, cls) { return gm(ST[s].type, ST[s].colors[c].cloth, cls); }
  function ava(p, cls) { return '<span class="d-ava' + (cls ? ' ' + cls : '') + '" style="background:' + p.bg + ';color:' + p.fg + '">' + esc(p.ini) + '</span>'; }
  function nameSC(s, c) { return ST[s].name + ' · ' + ST[s].colors[c].name; }

  /* 伪二维码 / 伪小程序码 / 伪条码：只是图形示意，不能扫 */
  function hashStr(s) { var h = 2166136261 >>> 0; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
  function rng(seed) { var s = seed >>> 0; return function () { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function qrSVG(code, cls) {
    var N = 25, m = [], r = rng(hashStr(code)), i, j, d = '';
    for (i = 0; i < N; i++) { m.push([]); for (j = 0; j < N; j++) m[i].push(false); }
    function finder(x, y) { for (i = 0; i < 7; i++) for (j = 0; j < 7; j++) m[y + i][x + j] = (i === 0 || i === 6 || j === 0 || j === 6) || (i >= 2 && i <= 4 && j >= 2 && j <= 4); }
    function quiet(x, y) { for (i = -1; i <= 7; i++) for (j = -1; j <= 7; j++) { var a = y + i, b = x + j; if (a >= 0 && a < N && b >= 0 && b < N) m[a][b] = false; } }
    quiet(0, 0); quiet(18, 0); quiet(0, 18);
    finder(0, 0); finder(18, 0); finder(0, 18);
    for (i = 8; i < 17; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
    for (i = 0; i < N; i++) for (j = 0; j < N; j++) {
      if ((i < 8 && j < 8) || (i < 8 && j > 16) || (i > 16 && j < 8) || i === 6 || j === 6) continue;
      m[i][j] = r() < 0.46;
    }
    for (i = 0; i < N; i++) for (j = 0; j < N; j++) if (m[i][j]) d += 'M' + j + ' ' + i + 'h1v1h-1z';
    return '<svg class="d-qr' + (cls ? ' ' + cls : '') + '" viewBox="0 0 25 25" shape-rendering="crispEdges" aria-hidden="true"><rect width="25" height="25" fill="#fff"/><path d="' + d + '" fill="currentColor"/></svg>';
  }
  function mpcodeSVG(cls) {
    var r = rng(20261218), d = '', k, a, x, y;
    for (k = 0; k < 92; k++) { a = r() * Math.PI * 2; var rad = 9 + r() * 27; x = 50 + Math.cos(a) * rad; y = 50 + Math.sin(a) * rad; if (r() < 0.5) d += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'h3v3h-3z'; }
    return '<svg class="d-mpcode" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" fill="#fff"/>' +
      [[27, 27, 180], [73, 27, 270], [27, 73, 90]].map(function (f) { return '<g transform="rotate(' + f[2] + ' ' + f[0] + ' ' + f[1] + ')"><path d="M' + (f[0] - 13) + ' ' + f[1] + 'a13 13 0 0 1 13 -13" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><circle cx="' + f[0] + '" cy="' + f[1] + '" r="4.6" fill="currentColor"/></g>'; }).join('') +
      '<path d="' + d + '" fill="currentColor"/></svg>';
  }
  function barcodeSVG(code, cls) {
    var x = 0, d = '', i, c;
    for (i = 0; i < code.length; i++) {
      c = code.charCodeAt(i);
      var w1 = 1 + (c % 3), w2 = 2 + (c % 2), g = 1 + ((c >> 3) % 2);
      d += 'M' + x + ' 0h' + w1 + 'v28h-' + w1 + 'z'; x += w1 + 1;
      d += 'M' + x + ' 0h' + w2 + 'v28h-' + w2 + 'z'; x += w2 + g;
    }
    return '<svg class="d-barcode' + (cls ? ' ' + cls : '') + '" viewBox="0 0 ' + (x + 2) + ' 28" preserveAspectRatio="none" aria-hidden="true"><path d="' + d + '" fill="currentColor"/></svg>';
  }

  /* ---------- 手机画面的外壳 ---------- */
  var TABS = {
    buyer:   [['today', 'sun', '今天'], ['po', 'receipt', '采购单'], ['stock', 'box', '库存'], ['me', 'user', '我的']],
    keeper:  [['today', 'sun', '今天'], ['inbox', 'inbox', '收货'], ['stock', 'box', '库存'], ['me', 'user', '我的']],
    manager: [['today', 'sun', '今天'], ['inbox', 'inbox', '收货'], ['stock', 'box', '库存'], ['me', 'user', '我的']],
    clerk:   [['today', 'sun', '今天'], ['scan', 'scan', '扫码开单'], ['cust', 'users', '顾客'], ['me', 'user', '我的']]
  };
  function statusHTML() { return '<div class="status"><span class="time">09:41</span><div class="capsule" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="div"></span><span class="close">×</span></div></div>'; }
  function navHTML(title, sub, back) {
    return '<nav class="nav">' + (back ? '<button type="button" class="back" data-act="back" aria-label="返回">' + svg('back') + '</button>' : '') +
      '<div class="d-nav-main"><div class="ttl">' + esc(title) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div></nav>';
  }
  function tabHTML(who, on) {
    return '<div class="tabbar"><div class="tabs">' + TABS[who].map(function (t) {
      var isOn = t[0] === on;
      return '<button type="button" class="tab-item' + (isOn ? ' on' : '') + '"' + (isOn ? '' : ' data-act="tab" data-tab="' + t[0] + '"') + '>' + svg(t[1]) + esc(t[2]) + '</button>';
    }).join('') + '</div><div class="home-ind"><i></i></div></div>';
  }
  function homeHead(who, greet) {
    var p = P[who];
    return '<div class="d-id">' + ava(p) + '<div><div class="d-id-role">' + esc(p.role) + '</div><div class="d-id-org">' + esc(p.org) + '</div></div></div><h1 class="greet d-greet">' + esc(greet) + '</h1>';
  }
  function briefHTML(text, items, acts) {
    return '<div class="card d-brief"><div class="brief-head"><span class="spark">' + svg('spark', 'sm') + '</span><b>今天的事</b><span class="ai">AI 早报</span></div><p class="brief-text">' + esc(text) + '</p>' +
      (items.length ? '<ul class="brief-list">' + items.map(function (it, i) { return '<li><span class="n">' + (i + 1) + '</span><div><b>' + esc(it[0]) + '</b><span>' + esc(it[1]) + '</span></div></li>'; }).join('') + '</ul>' : '') +
      (acts ? '<div class="act-row">' + acts + '</div>' : '') + '</div>';
  }
  function btn(label, attrs, cls) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '"' + (attrs || '') + '>' + esc(label) + '</button>'; }
  function metricsHTML(list) {
    return '<div class="metrics">' + list.map(function (m) { return '<div class="metric"><b>' + esc(m[0]) + '</b><span>' + esc(m[1]) + '</span>' + (m[2] ? '<em>' + esc(m[2]) + '</em>' : '') + '</div>'; }).join('') + '</div>';
  }
  function secHTML(title, right) { return '<div class="sec"><h3>' + esc(title) + '</h3>' + (right ? '<button type="button" class="link" data-toast="' + esc(right[0]) + '">' + esc(right[1]) + '</button>' : '') + '</div>'; }
  function footHTML(inner) { return '<div class="d-foot">' + inner + '</div>'; }

  /* 采购单（纸） */
  function paperHTML(cls) {
    var rows = '';
    ST.forEach(function (s, si) { s.colors.forEach(function (c) {
      var cells, price;
      if (c.run.F != null) cells = '<td colspan="4" class="pp-free">均码 ' + c.run.F + '</td>';
      else cells = SIZES.map(function (z) { return '<td' + (si === 1 && c.code === 'BLK' && z === 'M' ? ' class="smudge"' : '') + '>' + (c.run[z] != null ? c.run[z] : '·') + '</td>'; }).join('');
      price = si === 3 ? '<td class="blank"></td>' : '<td>' + s.cost + '</td>';
      rows += '<tr><td>' + s.id + '</td><td>' + s.name + '<i>' + c.name + '</i></td>' + cells + price + '</tr>';
    }); });
    return '<div class="d-paper' + (cls ? ' ' + cls : '') + '"><div class="pp-head"><b>' + PO.supplier + '</b><span>' + PO.market + '</span></div>' +
      '<div class="pp-meta">配码单 · 2026-12-15 · 客户：' + esc(B.name) + ' · 经手：林哲</div>' +
      '<table class="pp-tbl"><thead><tr><th>款号</th><th>品名 / 颜色</th><th colspan="4">S　M　L　XL</th><th>单价</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="pp-foot">合计 183 件 · ¥30,338 · 现款已结</div><span class="pp-stamp">已付款</span></div>';
  }

  /* 相机取景（拍采购单、扫吊牌共用） */
  function camHTML(inner, o) {
    return '<div class="d-cam' + (o.dark ? ' is-dark' : '') + '">' + statusHTML() +
      '<div class="d-cam-top"><b>' + esc(o.title) + '</b><span>' + o.hint + '</span></div>' +
      '<div class="d-cam-view' + (o.cls ? ' ' + o.cls : '') + '"' + (o.act ? ' data-act="' + o.act + '"' : '') + '><div class="d-corners"><i></i><i></i><i></i><i></i></div>' +
      (o.line ? '<div class="d-scanline"></div>' : '') + inner + '</div>' + (o.rest || '') + '</div>';
  }

  /* 成功块 */
  function okHTML(title, sub, stats) {
    return '<div class="d-ok"><span class="d-ok-ico">' + svg('check') + '</span><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') +
      (stats ? '<div class="d-ok-stats">' + stats.map(function (s) { return '<div><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>'; }).join('') + '</div>' : '') + '</div>';
  }
  function ledgerHTML(rows) {
    return '<div class="d-ledger">' + rows.map(function (r) {
      return '<div class="d-lg-row">' + (r.gm ? gmSC(r.gm[0], r.gm[1], 'xs') : '<span class="d-lg-ico">' + svg(r.icon || 'box', 'sm') + '</span>') +
        '<div class="d-lg-main"><b>' + esc(r.t) + '</b><span>' + esc(r.s || '') + '</span></div>' +
        (r.d ? '<b class="d-lg-delta ' + (r.cls || 'plus') + '">' + esc(r.d) + '</b>' : '') + '</div>';
    }).join('') + '</div>';
  }

  /* ---------- 状态 ---------- */
  var state = {
    shoot: false, fixQty: false, fixPrice: false,
    photos: 5, photoSet: { '0-0': 1, '0-1': 1, '0-2': 1, '1-0': 1, '1-1': 1 },
    submitted: false,
    recv: {}, defect: true,
    prices: [null, null, null, null, null], priceSel: 0,
    labelIdx: 0, printN: 0, printing: false,
    packed: 0, shipped: false, rcv: 0, received: false,
    cart: 0,
    pay: 'idle', added: false, delivered: false,
    color: 0, size: 1, trace: 5,
    wx: null, wxPhase: 'idle', wxOpen: false, wxTab: 'follow', wxAlt: false, wxMem: null, wxCards: [],
    wxBusy: '', wxProg: 0, wxScroll: 0, wxRecOpen: false
  };
  function recvTotal() { var n = 0; for (var k in state.recv) n += state.recv[k]; return n; }
  function flagsLeft() { return (!state.fixQty ? 1 : 0) + (!state.fixPrice ? 1 : 0); }
  /* 每个色码的实收数。演示里只展开大衣的两个颜色，其余款默认已经点清，但都算在进度里 */
  function recvReset() {
    state.recv = {}; state.defect = true;
    ST.forEach(function (s, si) { s.colors.forEach(function (c, ci) { Object.keys(c.run).forEach(function (z) { state.recv[si + '-' + ci + '-' + z] = c.run[z]; }); }); });
  }

  /* ==========================================================
     页面：采购
     ========================================================== */
  function rBuyToday() {
    return statusHTML() + '<div class="body pad">' + homeHead('buyer', '你好，林哲') +
      briefHTML('昨天提交的 12 款已入库 11 款。双面呢大衣黑 L 还欠 6 件，王老板说周四补。今天下午去四季青，把冬季最后一批补齐。',
        [['待提交草稿 1 份', '旺角服饰 · 上周谈好的 5 款'], ['在途采购单 2 张', '今天下午各到一单'], ['欠数 6 件', '双面呢大衣 黑 L · 周四补到']],
        btn('拍采购单', ' data-next') + btn('采购单列表', ' data-toast="演示里只走这一张采购单"', ' ghost')) +
      secHTML('本月', ['演示里不展开', '明细']) +
      metricsHTML([['5 单', '已入库'], ['612 件', '入库件数'], ['¥98,640', '采购额']]) + '</div>' + tabHTML('buyer', 'today');
  }

  function rBuyShoot() {
    var s = state.shoot;
    return camHTML(paperHTML(s ? 'is-shot' : ''), {
      title: '拍采购单', dark: true,
      hint: s ? '已拍 1 张，可以识别了' : '对准采购单，款号和数量拍清楚',
      cls: s ? 'is-done' : '', act: s ? '' : 'shoot', line: !s,
      rest: '<div class="d-cam-bottom"><div class="d-cam-row"><span class="d-thumb' + (s ? ' has' : '') + '">' + (s ? paperHTML('mini') : svg('image')) + '</span>' +
        '<button type="button" class="d-shutter' + (s ? ' off' : '') + '" data-act="shoot" aria-label="快门"><i></i></button>' +
        '<button type="button" class="d-cam-tool" data-toast="演示里不从相册选">' + svg('layers') + '相册</button></div>' +
        (s ? btn('识别这张单（1 张）', ' data-act="recognize" block') : '<p class="d-cam-hint">点快门拍一张</p>') + '</div>'
    });
  }

  function flagBox(note, acts) {
    return '<div class="d-flag"><span class="d-flag-ico">' + svg('alert', 'sm') + '</span><div class="d-flag-main"><b>需要你确认</b><span>' + esc(note) + '</span></div><div class="d-flag-acts">' + acts + '</div></div>';
  }

  function rBuyReview() {
    var left = flagsLeft();
    var h = statusHTML() + navHTML('校对识别结果', PO.supplier + ' · 12/15', true) + '<div class="body pad d-review">' +
      '<div class="d-review-top"><p>识别到<b>5 款</b>、<b>183 件</b>、<b>¥30,338</b></p>' +
      '<span class="d-flagpill' + (left ? ' warn' : ' ok') + '">' + (left ? left + ' 处待确认' : '都确认了') + '</span>' +
      '<button type="button" class="d-thumb has sm" data-toast="演示里放大看原图" aria-label="看原图">' + paperHTML('mini') + '</button></div>' +
      '<p class="d-tip">' + svg('spark', 'sm') + '可疑的地方是规则标出来的，不是模型自己报的把握度</p>';
    ST.forEach(function (s, si) {
      var inN = D.styleQty(s), miss = si === 3 && !state.fixPrice;
      h += '<section class="d-rv"><header class="d-rv-head">' + gm(s.type, s.colors[0].cloth, 'xs') + '<div><b>' + s.name + '</b><span>' + s.id + ' · ' + inN + ' 件</span></div>' +
        '<div class="d-rv-price">' + (miss ? '<span class="d-pill warn">缺单价</span>' : '<b>' + money(s.cost) + '</b><span>进货价</span>') + '</div></header>';
      s.colors.forEach(function (c, ci) {
        var qtyFlag = si === 1 && c.code === 'BLK' && !state.fixQty;
        var run = qtyFlag ? { S: 3, M: PO.flags.qty.wrong, L: 5 } : c.run;
        h += '<div class="d-rv-color"><i style="background:' + CLOTH[c.cloth].fill + '"></i><b>' + c.name + '</b><span class="d-rv-run">' + runText(run) + '</span><em>' + runSum(run) + ' 件</em></div>';
        if (qtyFlag) h += flagBox(PO.flags.qty.note, btn('改为 7', ' data-act="fix" data-fix="qty" sm') + btn('保留 70', ' data-act="fix" data-fix="qty70" sm ghost'));
      });
      if (miss) h += flagBox(PO.flags.price.note, btn('采用 ' + money(PO.flags.price.suggest), ' data-act="fix" data-fix="price" sm'));
      h += '</section>';
    });
    h += '</div>' + footHTML(btn('都对，下一步：拍实物照片', ' data-act="review-next" block'));
    return h;
  }

  function slotHTML(si, i, lab, view) {
    var key = si + '-' + i, has = !!state.photoSet[key];
    var inner = has ? (view === 'detail' ? '<span class="d-fab" style="--c:' + CLOTH[ST[si].colors[0].cloth].fill + ';--ci:' + CLOTH[ST[si].colors[0].cloth].dark + '"></span>' : gm(ST[si].type, ST[si].colors[0].cloth, 'md' + (view === 'back' ? ' is-back' : ''))) : svg('camera');
    return '<button type="button" class="d-slot' + (has ? ' has' : '') + '" data-act="snap" data-s="' + si + '" data-i="' + i + '" aria-label="' + lab + '">' + inner + '<span>' + lab + '</span></button>';
  }
  function rBuyPhotos() {
    var labs = ['正面', '背面', '细节'], views = ['front', 'back', 'detail'];
    var h = statusHTML() + navHTML('拍实物照片', '这些照片就是商城的商品图', true) +
      '<div class="body pad"><div class="d-progress"><span>已拍 <b id="phN">' + state.photos + '</b> / 15</span><div class="bar"><i id="phBar" style="width:' + Math.round(state.photos / 15 * 100) + '%"></i></div></div>';
    ST.forEach(function (s, si) {
      var n = labs.filter(function (x, i) { return state.photoSet[si + '-' + i]; }).length;
      h += '<section class="d-ph"><header>' + gm(s.type, s.colors[0].cloth, 'xs') + '<div><b>' + s.name + '</b><span>' + s.id + '</span></div><em class="' + (n === 3 ? 'ok' : '') + '">' + n + ' / 3</em></header><div class="d-slots">' +
        labs.map(function (lab, i) { return slotHTML(si, i, lab, views[i]); }).join('') + '</div></section>';
    });
    h += '</div>' + footHTML(btn(state.photos === 15 ? '都拍好了，去提交' : '先这样，去提交（还可以回来补拍）', ' data-next block'));
    return h;
  }

  function rBuySubmit() {
    if (!state.submitted) {
      return statusHTML() + navHTML('提交采购单', PO.no, true) + '<div class="body pad">' +
        '<div class="card d-sum"><div class="d-sum-row"><span>供应商</span><b>' + PO.supplier + '</b></div><div class="d-sum-row"><span>采购员</span><b>林哲 · 总部采购部</b></div>' +
        '<div class="d-sum-big"><div><b>5</b><span>款</span></div><div><b>11</b><span>配色</span></div><div><b>183</b><span>件</span></div><div><b>¥30,338</b><span>采购额</span></div></div></div>' +
        '<div class="d-strip">' + ST.map(function (s) { return gm(s.type, s.colors[0].cloth, 'md'); }).join('') + '</div>' +
        secHTML('提交以后') + '<ol class="d-steps"><li><b>流转到库房</b><span>周师傅验货、验数、入库</span></li><li><b>入库后总部定价</b><span>定价、打价签、上架</span></li><li><b>款和色码的档案同时建好</b><span>后面的步骤都挂在这份档案上，不用重复录入</span></li></ol>' +
        '</div>' + footHTML(btn('提交并流转到库房', ' data-act="submit" block'));
    }
    return statusHTML() + navHTML('提交采购单', PO.no, true) + '<div class="body pad">' +
      okHTML('已提交', '已流转到库房 · 已通知周建国', [['PO-20261215-01', '采购单号'], ['183 件', '5 款 11 配色'], ['15 张', '实物照片']]) +
      secHTML('这张单接下来') + '<ol class="d-steps is-done"><li><b>库房验货验数</b><span>今天下午</span></li><li><b>总部定价、打价签</b><span>入库以后</span></li><li><b>上架</b><span>线上线下同时可售</span></li></ol>' +
      '</div>' + footHTML(btn('下一屏：库房', ' data-next block'));
  }

  /* ==========================================================
     页面：库房
     ========================================================== */
  function rWhInbox() {
    return statusHTML() + '<div class="body pad">' + homeHead('keeper', '你好，周师傅') +
      briefHTML('下午到了一单新的：5 款 183 件，林哲 14:20 提交的。昨天那单的大衣黑 L 还欠 6 件，周四补到。',
        [['待验 2 单', 'PO-20261215-01 排在最前'], ['今天已入库 1 单', '96 件 · 恒源毛织'], ['欠数 6 件', '双面呢大衣 黑 L']],
        btn('开始验货', ' data-next') + btn('总仓库存', ' data-toast="演示里不展开"', ' ghost')) +
      secHTML('待收货') +
      '<button type="button" class="card d-inbox" data-next><div class="d-inbox-top"><span class="d-pill info">待收货</span><b>' + PO.no + '</b><em>今天 14:20</em></div>' +
      '<div class="d-inbox-main">' + gm('coat', 'oat', 'xs') + '<div><b>' + PO.supplier + '</b><span>5 款 · 11 配色 · 183 件</span></div>' + svg('chevron') + '</div></button>' +
      '<button type="button" class="card d-inbox" data-toast="昨天那单，演示里不展开"><div class="d-inbox-top"><span class="d-pill warn">部分入库</span><b>PO-20261212-02</b><em>昨天</em></div>' +
      '<div class="d-inbox-main">' + gm('coat', 'black', 'xs') + '<div><b>恒源毛织</b><span>欠数 6 件 · 双面呢大衣 黑 L</span></div>' + svg('chevron') + '</div></button>' +
      metricsHTML([['4,216 件', '总仓库存'], ['3 单', '本周入库'], ['2 单', '待验']]) + '</div>' + tabHTML('keeper', 'today');
  }

  function stepRowHTML(label, exp, got, key, extra) {
    var st = got === exp ? 'ok' : (got < exp ? 'short' : 'over');
    return '<div class="d-step' + (extra ? ' ' + extra : '') + '" data-key="' + key + '"><b>' + label + '</b><span>应到 ' + exp + '</span>' +
      '<div class="d-step-ctl"><button type="button" data-act="recv" data-d="-1" data-key="' + key + '" aria-label="少一件">' + svg('minus', 'sm') + '</button><b class="d-step-n">' + got + '</b><button type="button" data-act="recv" data-d="1" data-key="' + key + '" aria-label="多一件">' + svg('plus', 'sm') + '</button></div>' +
      '<em class="d-step-st ' + st + '">' + (st === 'ok' ? svg('check', 'sm') : (st === 'short' ? '少 ' + (exp - got) : '多 ' + (got - exp))) + '</em></div>';
  }
  function rWhCheck() {
    var h = statusHTML() + navHTML('验货验数', PO.no + ' · ' + PO.supplier, true) +
      '<div class="d-progress is-sticky"><span>已点数 <b id="rkN">' + recvTotal() + '</b> / 183 件</span><div class="bar"><i id="rkBar" style="width:' + Math.round(recvTotal() / 183 * 100) + '%"></i></div></div>' +
      '<div class="body pad"><div class="d-toolbar"><span>默认等于应到数，点 − 改少</span><button type="button" class="btn ghost sm" data-toast="扫吊牌上的条码，会直接跳到那一行">' + svg('scan', 'sm') + '扫吊牌定位</button></div>';
    [0, 1].forEach(function (ci) {
      var c = ST[0].colors[ci];
      h += '<section class="d-chk"><header>' + gm('coat', c.cloth, 'xs') + '<div><b>双面呢大衣</b><span>' + c.name + '</span></div><em>' + runSum(c.run) + ' 件</em></header>' +
        SIZES.map(function (z) { return stepRowHTML(z, c.run[z], state.recv['0-' + ci + '-' + z], '0-' + ci + '-' + z); }).join('');
      if (ci === 1 && state.defect) h += '<div class="d-defect">' + svg('alert', 'sm') + '<div><b>瑕疵 1 件 · L 码</b><span>' + IN.defect.why + ' · 已拍照 · 退回供应商，不入库</span></div><button type="button" data-toast="瑕疵：扣子松动 · 照片已附在采购单上">详情</button></div>';
      h += '</section>';
    });
    h += '<section class="d-chk is-fold">';
    [[1, '高领羊绒衫', 45], [2, '直筒西裤', 34], [3, '法兰绒衬衫', 36], [4, '羊毛围巾', 32]].forEach(function (r) {
      h += '<div class="d-fold"><span class="d-fold-ico">' + svg('check', 'sm') + '</span>' + gm(ST[r[0]].type, ST[r[0]].colors[0].cloth, 'xs') + '<b>' + r[1] + '</b><span>' + r[2] + ' 件 · 已点数</span></div>';
    });
    h += '</section></div>' + footHTML('<p class="d-foot-note">点数 <b id="ftRecv">' + recvTotal() + '</b> · 瑕疵 <b>1</b> · 入库 <b id="ftIn">' + (recvTotal() - 1) + '</b></p>' + btn('完成入库', ' data-act="inbound" block'));
    return h;
  }

  function rWhDone() {
    return statusHTML() + navHTML('入库', PO.no, true) + '<div class="body pad">' +
      okHTML('入库完成', '12/15 16:40 · 周建国', [['183 件', '点数'], ['1 件', '瑕疵'], ['182 件', '入库']]) +
      secHTML('库存流水', ['只追加，不改历史', '规则']) + ledgerHTML(
        IN.ledger.slice(0, 5).map(function (r) { return { gm: [r.style, r.color], t: nameSC(r.style, r.color), s: PO.no + ' · 周建国', d: '+' + r.n, cls: 'plus' }; }).concat([
          { icon: 'alert', t: '双面呢大衣 · 黑 · L', s: '瑕疵 1 件 · 扣子松动 · 退回', d: '−1', cls: 'warn' },
          { icon: 'box', t: '其余 6 行', s: '西裤、衬衫、围巾 · 共 102 件', d: '+102', cls: 'plus' }
        ])) +
      '<p class="d-tip">' + svg('bell', 'sm') + '已通知总部 何蕾 定价</p></div>' + footHTML(btn('去总部看定价', ' data-next block'));
  }

  /* ==========================================================
     页面：管理后台（电脑窗口）
     ========================================================== */
  var PC_NAV = [['工作台', 'sun'], ['采购', 'receipt'], ['库存', 'box'], ['调拨', 'truck'], ['定价与价签', 'tag'], ['订单', 'basket'], ['业绩', 'board'], ['客户', 'users'], ['营销', 'mega']];
  /* title 为空时不画页头，把高度让给内容 */
  function pcShell(active, title, sub, body, footRight, footLeft) {
    return '<div class="pc-titlebar"><i class="wx-light r"></i><i class="wx-light y"></i><i class="wx-light g"></i><b>如故 · 管理后台</b><span class="pc-url">零售 / ' + esc(active === 'trace' ? '商品追溯' : active) + '</span></div>' +
      '<div class="pc-main"><aside class="pc-side"><div class="pc-logo">' + esc(B.mark) + '<span>如故 Remo</span></div><nav class="pc-nav">' +
      PC_NAV.map(function (n) { var on = n[0] === active; return '<button type="button" class="pc-ni' + (on ? ' on' : '') + '"' + (on ? '' : ' data-toast="演示里只走这一页"') + '>' + svg(n[1], 'sm') + n[0] + '</button>'; }).join('') +
      '</nav><div class="pc-me">' + ava(P.hq, 'sm') + '<div><b>' + P.hq.name + '</b><span>' + P.hq.role + '</span></div></div></aside>' +
      '<section class="pc-page' + (title ? '' : ' is-bare') + '">' + (title ? '<header class="pc-head"><div><h1>' + esc(title) + '</h1><p>' + esc(sub) + '</p></div></header>' : '') + body + '</section></div>' +
      '<div class="pc-foot"><span>' + esc(footLeft || '') + '</span><div class="pc-foot-acts">' + (footRight || '') + '</div></div>';
  }
  function pcBtn(label, attrs, cls) { return '<button type="button" class="pc-btn' + (cls ? ' ' + cls : '') + '"' + (attrs || '') + '>' + esc(label) + '</button>'; }
  function card(title, body, right) { return '<section class="pc-card"><header><h3>' + esc(title) + '</h3>' + (right || '') + '</header>' + body + '</section>'; }

  function rHqPrice() {
    var done = state.prices.filter(function (p) { return p != null; }).length;
    var rows = ST.map(function (s, i) {
      var inN = IN.ledger.filter(function (r) { return r.style === i; }).reduce(function (n, r) { return n + r.n; }, 0);
      var p = state.prices[i], on = state.priceSel === i;
      return '<tr class="' + (on ? 'on' : '') + '" data-act="pick" data-s="' + i + '"><td><div class="pc-prod-cell">' + gm(s.type, s.colors[0].cloth, 'xs') + '<div><b>' + s.name + '</b><span>' + s.id + ' · ' + s.colors.length + ' 色 · 入库 ' + inN + ' 件</span></div></div></td>' +
        '<td><span class="pc-sugg"><b>' + money(s.price) + '</b><i>成本 ' + money(s.cost) + '</i></span></td>' +
        '<td>' + (p == null ? '<button type="button" class="pc-pricebox todo" data-act="price-row" data-s="' + i + '">待定 · 采用建议</button>' : '<span class="pc-pricebox done">' + money(p) + '</span>') + '</td>' +
        '<td>' + (p == null ? '<span class="pc-badge wait">待定价</span>' : '<span class="pc-badge ok">已定价</span>') + '</td></tr>';
    });
    var sel = ST[state.priceSel], sc = sel.colors[0];
    return pcShell('定价与价签', '定价', '库房今天入库 5 款 182 件 · ' + PO.no,
      '<div class="pc-split is-price">' + card('待定价', '<table class="pc-tbl"><thead><tr><th>款</th><th>建议零售价</th><th>零售价</th><th>状态</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>' +
        '<p class="pc-note">建议价 = 成本 × 3.3，再落到常用的价格点上。成本来自采购单，不用再录一遍。</p>',
        pcBtn('一键采用建议价', ' data-act="price-apply"' + (done === 5 ? ' disabled' : ''))) +
      '<aside class="pc-card pc-preview"><div class="pc-preview-visual">' + gm(sel.type, sc.cloth, 'lg') + '</div><b>' + sel.name + '</b><span>' + sel.id + ' · ' + sel.material + '</span>' +
        '<div class="pc-preview-price"><span>零售价</span><b>' + (state.prices[state.priceSel] == null ? '待定' : money(state.prices[state.priceSel])) + '</b></div>' +
        '<div class="pc-mini-label"><b>' + esc(B.mark) + '</b><span>' + sel.name + '</span><em>' + money(sel.price) + '</em></div></aside></div>',
      pcBtn('保存定价，去打价签', done === 5 ? ' data-next' : ' data-act="price-remind"', ' primary'),
      '5 款 · 已定价 ' + done + ' / 5');
  }

  function labelHTML(s, c, z, big) {
    var code = skuCode(s, c, z);
    return '<div class="d-label' + (big ? ' is-big' : '') + '"><div class="lb-top"><b>' + esc(B.mark) + '</b><span>' + code + '</span></div><div class="lb-name">' + s.name + '</div>' +
      '<div class="lb-attr">' + c.name + ' / ' + z + '</div><div class="lb-row"><div class="lb-price"><i>¥</i>' + num(s.price) + '</div><div class="lb-codes">' + barcodeSVG(code) + qrSVG(code) + '</div></div></div>';
  }
  function rHqLabel() {
    var chips = [], all = [];
    ST.forEach(function (s, si) { s.colors.forEach(function (c, ci) { (c.run.F ? ['F'] : SIZES).forEach(function (z) { if (c.run[z] != null) all.push([si, ci, z]); }); }); });
    ST.slice(0, 2).forEach(function (s, si) { s.colors.forEach(function (c, ci) { (c.run.F ? ['F'] : SIZES).forEach(function (z) { if (c.run[z] != null) chips.push([si, ci, z]); }); }); });
    var pick = all[state.labelIdx] || all[0], s = ST[pick[0]], c = s.colors[pick[1]];
    var chipHTML = chips.map(function (x, i) { var on = x[0] === pick[0] && x[1] === pick[1] && x[2] === pick[2]; return '<button type="button" class="pc-chip' + (on ? ' on' : '') + '" data-act="label-pick" data-code="' + skuCode(ST[x[0]], ST[x[0]].colors[x[1]], x[2]) + '">' + ST[x[0]].name.slice(0, 4) + ' ' + ST[x[0]].colors[x[1]].name + ' ' + x[2] + '</button>'; }).join('');
    var print = state.printing
      ? '<div class="pc-printing">' + svg('printer', 'sm') + '<div><b>正在打印</b><span>已出 ' + state.printN + ' / 182 张</span></div></div><div class="pc-bar"><i style="width:' + Math.round(state.printN / 182 * 100) + '%"></i></div>'
      : (state.printN >= 182 ? '<div class="pc-printing is-ok">' + svg('tick', 'sm') + '<div><b>已打印 182 张</b><span>库房 · 标签机 1 · 40 × 30 mm</span></div></div>' : '');
    return pcShell('定价与价签', '价签', '打印数量默认等于在库数；同一张码，店员、库房、顾客都能扫',
      '<div class="pc-split is-label"><div>' + card('价签预览 · 放大 2.2 倍', '<div class="pc-label-stage">' + labelHTML(s, c, pick[2], true) + '</div><div class="pc-chips">' + chipHTML + '<span class="pc-more">…共 33 个色码，每件一张</span></div>') + '</div>' +
      '<div>' + card('打印', '<div class="pc-kv-list"><div><span>打印机</span><b>' + svg('printer', 'sm') + '库房 · 标签机 1</b></div><div><span>连接方式</span><b>云打印 · 在线</b></div><div><span>款 / 色码</span><b>5 款 · 11 配色 · 33 个色码</b></div><div><span>打印张数</span><b>182 张（按在库数）</b></div></div>' + print,
        state.printN >= 182 ? '' : pcBtn('打印价签', ' data-act="print" primary')) +
        card('上架', '<div class="pc-switch-row"><div class="pc-switch on" role="switch" aria-checked="true"><i></i></div><div><b>线上线下同时上架</b><span>顾客小程序可以选色选码下单；门店吊牌可以扫码开单</span></div></div><div class="pc-up-next"><span>打完价签，点一下就上架。</span>' + pcBtn('上架 5 款', ' data-next', state.printN >= 182 ? ' primary' : ' ghost') + '</div>') + '</div></div>',
      pcBtn('看顾客端', ' data-next', ' primary'), '价签上的二维码是一条自有链接，换打开方式不用重印');
  }

  /* ==========================================================
     页面：顾客小程序
     ========================================================== */
  function cmNav(title) { return statusHTML() + '<nav class="nav cm-nav"><button type="button" class="back" data-act="back" aria-label="返回">' + svg('back') + '</button><div class="d-nav-main"><div class="ttl">' + esc(title) + '</div></div><button type="button" class="cm-share" data-toast="演示里不分享">' + svg('share', 'sm') + '</button></nav>'; }
  function rHqListed() {
    var s = ST[0], c = s.colors[state.color], z = SIZES[state.size];
    var stock = { M: '滨江店有货 · 3 件，可以到店试穿', S: '滨江店有货 · 1 件', L: '滨江店有货 · 2 件', XL: '总仓发货 · 2 到 3 天到家' };
    return '<div class="cm">' + cmNav(B.mall) +
      '<div class="body"><div class="cm-hero">' + gm(s.type, c.cloth, 'xl') + '<span class="cm-badge">新到 · 滨江店</span></div>' +
      '<div class="cm-pad"><div class="cm-price"><b>' + num(s.price) + '</b><span>已售 6 件</span></div><h1 class="cm-name">' + s.name + '</h1><p class="cm-sub">' + s.material + ' · 门店实拍</p>' +
      '<div class="cm-opt"><span>颜色</span><div>' + s.colors.map(function (x, i) { return '<button type="button" class="cm-swatch' + (i === state.color ? ' on' : '') + '" data-act="pick-color" data-i="' + i + '"><i style="background:' + CLOTH[x.cloth].fill + '"></i>' + x.name + '</button>'; }).join('') + '</div></div>' +
      '<div class="cm-opt"><span>尺码</span><div>' + SIZES.map(function (x, i) { return '<button type="button" class="cm-size' + (i === state.size ? ' on' : '') + '" data-act="pick-size" data-i="' + i + '">' + x + '</button>'; }).join('') + '</div></div>' +
      '<p class="cm-stock">' + svg('store', 'sm') + stock[z] + '</p>' +
      '<div class="cm-photos">' + gm(s.type, c.cloth, 'md') + gm(s.type, c.cloth, 'md is-back') + '<span class="d-fab lg" style="--c:' + CLOTH[c.cloth].fill + ';--ci:' + CLOTH[c.cloth].dark + '"></span></div>' +
      '<p class="cm-cap">正面 · 背面 · 面料细节 —— 采购员在档口拍的</p>' +
      '<p class="cm-note">' + svg('tick', 'sm') + '线上下单快递到家；也可以到滨江店试穿后购买。</p></div></div>' +
      '<div class="cm-foot"><button type="button" class="cm-tool" data-toast="如故商城已有 AI 导购助手">' + svg('message') + '客服</button><button type="button" class="cm-btn" data-toast="已加入购物车">加入购物车</button><button type="button" class="cm-btn solid" data-toast="演示里从门店扫码开单购买">立即购买</button></div></div>';
  }

  /* ==========================================================
     页面：调拨
     ========================================================== */
  function trRows(checkedFn) {
    return TR.rows.map(function (r, i) {
      var n = runSum(r.run), on = checkedFn ? checkedFn(i) : state.packed > i;
      return '<div class="d-tr' + (on ? ' on' : '') + '"' + (checkedFn === null ? ' data-act="pack" data-i="' + i + '"' : '') + '><span class="d-tr-check">' + (on ? svg('check', 'sm') : '') + '</span>' + gmSC(r.style, r.color, 'xs') +
        '<div class="d-tr-main"><b>' + nameSC(r.style, r.color) + '</b><span>' + runText(r.run) + '</span></div><em>' + n + ' 件</em></div>';
    }).join('');
  }
  function rTrPack() {
    if (state.shipped) {
      return statusHTML() + navHTML('发货单', TR.no, true) + '<div class="body pad">' + okHTML('已发货', TR.sentAt + ' · 周建国', [['−40', '总仓'], ['40', '在途'], ['0', '差异']]) +
        secHTML('这张发货单') + '<ol class="d-steps is-done"><li class="is-now"><b>库房已发货</b><span>总仓减 40 件，货在路上</span></li><li><b>门店收货确认</b><span>滨江店 · 郑楠</span></li><li><b>库存落到门店</b><span>确认之后才算门店的</span></li></ol></div>' +
        footHTML(btn('下一屏：门店收货', ' data-next block'));
    }
    var done = state.packed >= TR.rows.length;
    return statusHTML() + navHTML('拣货发货', TR.no + ' · 总仓 → 滨江店', true) +
      '<div class="d-progress is-sticky"><span>已扫码核对 <b id="pkN">' + state.packed + '</b> / ' + TR.rows.length + ' 行 · 40 件</span><div class="bar"><i id="pkBar" style="width:' + Math.round(state.packed / TR.rows.length * 100) + '%"></i></div></div>' +
      '<div class="body pad"><div class="d-toolbar"><span>' + svg('scan', 'sm') + '扫一件吊牌，勾一行</span><button type="button" class="btn ghost sm" data-act="pack-all">' + (done ? '已核对' : '全部核对') + '</button></div><div class="d-trs">' + trRows(null) + '</div>' +
      '<p class="d-tip">滨江店要货 · 店长 郑楠 12/15 申请</p></div>' +
      footHTML(btn(done ? '确认发货（40 件）' : '还有 ' + (TR.rows.length - state.packed) + ' 行没核对', ' data-act="ship" block' + (done ? '' : ' disabled')));
  }
  function rTrReceive() {
    if (state.received) {
      return statusHTML() + navHTML('门店收货', TR.no, true) + '<div class="body pad">' + okHTML('已收货', TR.arrivedAt + ' · 滨江店 · 郑楠', [['+40', '滨江店库存'], ['40', '实收'], ['0', '差异']]) +
        secHTML('现在门店有货了') + ledgerHTML(TR.rows.slice(0, 4).map(function (r) { return { gm: [r.style, r.color], t: nameSC(r.style, r.color), s: runText(r.run), d: '+' + runSum(r.run), cls: 'plus' }; })) + '</div>' +
        footHTML(btn('去门店', ' data-next block'));
    }
    return statusHTML() + navHTML('门店收货', TR.no + ' · 来自总仓', true) +
      '<div class="d-progress is-sticky"><span>扫码核对 <b id="rcN">' + state.rcv + '</b> / 40 件</span><div class="bar"><i id="rcBar" style="width:' + Math.round(state.rcv / 40 * 100) + '%"></i></div></div>' +
      '<div class="body pad"><div class="d-toolbar"><span>' + svg('scan', 'sm') + '逐件扫吊牌核对</span><button type="button" class="btn ghost sm" data-toast="少件、破损可以记差异，挂给总部处理">记差异</button></div><div class="d-trs">' + trRows(function (i) { return state.rcv >= 40; }) + '</div>' +
      '<p class="d-tip">总仓 ' + TR.sentAt + ' 发出 · 今天上午到店</p></div>' +
      footHTML(btn('确认收货，库存落入门店', ' data-act="receive" block'));
  }

  /* ==========================================================
     页面：门店销售
     ========================================================== */
  function rSaleToday() {
    return statusHTML() + '<div class="body pad">' + homeHead('clerk', '苏晴，下午好') +
      briefHTML('前天到的大衣和羊绒衫已经上货架。周妍上周说这周来看大衣，她的 M 码到了 3 件。今天有 3 位该回访，2 位顾客买了还没加微信。',
        [['今日 ¥3,860 · 5 单', '门店今天排第 1'], ['待回访 3 位', '其中 1 位今天到店'], ['已购未加微 2 位', '下次到店记得提']],
        btn('扫码开单', ' data-act="go-scan"') + btn('我的顾客', ' data-toast="演示里不展开"', ' ghost')) +
      secHTML('本月') + metricsHTML([['¥86,420', '我的业绩', '门店第 1'], ['92%', '回访完成率'], ['168', '我的顾客']]) + '</div>' + tabHTML('clerk', 'today');
  }
  function rSaleScan() {
    var items = OR.items, n = state.cart, last = n ? items[n - 1] : null;
    var cart = items.slice(0, n).map(function (it) { return '<div class="d-ci">' + gmSC(it.style, it.color, 'xs') + '<div><b>' + nameSC(it.style, it.color) + '</b><span>' + (it.size === 'F' ? '均码' : it.size + ' 码') + ' · 滨江店有货</span></div><em>' + money(it.price) + '</em></div>'; }).join('');
    var tag = '<div class="d-tag">' + labelHTML(ST[0], ST[0].colors[0], 'M') + '</div>';
    return camHTML(tag, {
      title: '扫吊牌开单', dark: true, hint: '滨江店 · 业绩记在苏晴名下', cls: 'is-tag', act: n < 3 ? 'scan' : '', line: n < 3,
      rest: '<div class="d-scan-res"' + (last ? '' : ' data-empty="1"') + '>' + (last ? svg('tick', 'sm') + '<span>已识别 <b>' + nameSC(last.style, last.color) + '</b> · ' + (last.size === 'F' ? '均码' : last.size + ' 码') + ' · ' + money(last.price) + '</span>' : svg('scan', 'sm') + '<span>对准吊牌上的二维码</span>') + '</div>' +
        '<div class="d-cart"><header><b>本单 ' + n + ' 件</b><span>' + money(items.slice(0, n).reduce(function (a, x) { return a + x.price; }, 0)) + '</span></header>' +
        (cart || '<p class="d-cart-empty">扫到的衣服会出现在这里</p>') + '</div>' +
        '<div class="d-cam-bottom"><div class="d-cam-row is-cta">' + (n < 3 ? btn('继续扫', ' data-act="scan" ghost') : '') + btn(n ? '生成订单，请顾客扫码' : '先扫一件商品', n ? ' data-next' : ' data-toast="先扫一件商品"', '') + '</div></div>'
    });
  }
  function rSaleQr() {
    return statusHTML() + navHTML('订单', OR.no + ' · 滨江店', true) + '<div class="body pad d-qrpage">' +
      '<div class="card d-qr-card"><div class="d-qr-top"><span class="d-pill warn">待支付</span><em>' + OR.at.slice(6) + ' 创建</em></div><b class="d-qr-amt">' + money(OR.total) + '</b><span class="d-qr-sub">共 3 件</span>' +
      '<div class="d-qr-pic">' + mpcodeSVG() + '</div><p class="d-qr-t">请顾客用微信「扫一扫」</p>' +
      '<p class="d-wait"><i></i>等待顾客扫码支付…</p></div>' +
      ledgerHTML([{ icon: 'user', t: '销售员工 · 苏晴', s: '顾客支付后，业绩记在你的名下' }, { icon: 'box', t: '已为本单占住 3 件', s: '滨江店库存 · 未支付会自动放回' }]) +
      '</div>' + footHTML(btn('顾客不买了，取消订单', ' data-toast="已取消，3 件库存已放回"', ' ghost') + btn('看顾客手机上', ' data-next'));
  }

  function payHead() {
    return '<div class="cm-ok"><span class="cm-ok-ico">' + svg('check') + '</span><b>支付成功</b><span>' + money(OR.total) + ' · 已通知店员苏晴</span></div>';
  }
  function rCustPay() {
    if (state.pay === 'ok') {
      return '<div class="cm">' + cmNav('支付结果') + '<div class="body cm-pad">' + payHead() + '<div class="cm-next">' + btn('查看订单', ' data-toast="订单号 ' + OR.no + '"', ' ghost') + btn('完成', ' data-next') + '</div></div></div>';
    }
    var busy = state.pay === 'busy';
    var rows = OR.items.map(function (it) { return '<div class="d-ci">' + gmSC(it.style, it.color, 'xs') + '<div><b>' + nameSC(it.style, it.color) + '</b><span>' + (it.size === 'F' ? '均码' : it.size + ' 码') + '</span></div><em>' + money(it.price) + '</em></div>'; }).join('');
    return '<div class="cm">' + cmNav('确认订单') + '<div class="body cm-pad">' +
      '<div class="cm-store">' + svg('store', 'sm') + '<div><b>' + esc(B.name) + ' · 滨江店</b><span>到店自取 · 店员苏晴为您服务</span></div></div>' +
      '<div class="card cm-items">' + rows + '</div>' +
      '<div class="card cm-sum"><div><span>商品金额</span><b>' + money(OR.total) + '</b></div><div><span>优惠</span><b>−¥0</b></div><div><span>本单积分</span><b class="cm-plus">+' + OR.points + '</b></div></div>' +
      '</div><div class="cm-foot"><div class="cm-total"><span>合计</span><b>' + money(OR.total) + '</b></div><button type="button" class="cm-btn solid is-pay' + (busy ? ' busy' : '') + '" data-act="pay"' + (busy ? ' disabled' : '') + '>' + (busy ? '正在支付…' : svg('wallet', 'sm') + ' 微信支付') + '</button></div></div>';
  }
  function rCustAdd() {
    var a = state.added;
    return '<div class="cm">' + cmNav('支付成功') + '<div class="body cm-pad">' + payHead() +
      '<div class="card cm-adv"><div class="cm-adv-head"><span>您的专属顾问</span><em>刚才在滨江店为您服务</em></div>' +
      '<div class="cm-adv-row">' + ava(P.clerk, 'lg') + '<div><b>苏晴</b><span>搭配顾问 · 滨江店</span></div>' +
      '<button type="button" class="cm-add' + (a ? ' done' : '') + '" data-act="' + (a ? 'toast' : 'add-wecom') + '"' + (a ? ' data-toast="已发送邀请，苏晴通过后就是好友了"' : '') + '>' + (a ? svg('check', 'sm') + '已添加' : svg('wecom', 'sm') + '添加企业微信') + '</button></div>' +
      '<p class="cm-adv-note">有您的码、新款到店，苏晴会在企业微信里告诉你。</p><p class="cm-adv-small">加不加由您决定，不加不影响积分和售后。</p></div>' +
      '<div class="card cm-points"><div><b>+' + OR.points + '</b><span>积分已到账</span></div><button type="button" data-toast="积分商城是如故已有的能力">去积分商城' + svg('chevron', 'sm') + '</button></div>' +
      '<div class="cm-next">' + btn('查看订单', ' data-toast="订单号 ' + OR.no + '"', ' ghost') + btn('完成', ' data-next') + '</div></div></div>';
  }
  function rSaleDone() {
    var items = OR.items.map(function (it) { return '<div class="d-ci">' + gmSC(it.style, it.color, 'xs') + '<div><b>' + nameSC(it.style, it.color) + '</b><span>' + (it.size === 'F' ? '均码' : it.size + ' 码') + '</span></div><em>' + money(it.price) + '</em></div>'; }).join('');
    var rows = [
      { icon: 'board', t: '业绩 +' + money(OR.total), s: '归属 苏晴 · 今日 ' + money(OR.clerkDayBefore + OR.total) + ' · ' + (OR.clerkDayCount + 1) + ' 单', cls: 'plus' },
      { icon: 'box', t: '滨江店库存 −3', s: '双面呢大衣 燕麦米 M 剩 2 件', cls: 'minus' },
      { icon: 'wecom', t: state.added ? '周妍 已加企微' : '周妍 还没加企微', s: state.added ? '顾问就是苏晴 · 三天后提醒回访' : '下次到店记得提一句', cls: state.added ? 'plus' : 'warn' }
    ];
    if (!state.delivered) {
      return statusHTML() + navHTML('订单', OR.no, true) + '<div class="body pad"><div class="d-paid"><i></i><div><b>顾客已支付 ' + money(OR.total) + '</b><span>周妍 · 会员 · 15:37</span></div></div><div class="card d-items">' + items + '</div>' +
        secHTML('确认交付，这些同时记上') + ledgerHTML(rows) +
        '<p class="d-tip">' + svg('shirt', 'sm') + '衣服已经在顾客手里，点确认交付，订单就完成了</p></div>' + footHTML(btn('确认交付', ' data-act="deliver" block'));
    }
    return statusHTML() + navHTML('订单', OR.no, true) + '<div class="body pad">' + okHTML('已完成', '顾客可以把衣服带走了', [['+' + money(OR.total).slice(1), '业绩 · 苏晴'], ['−3', '滨江店库存'], ['3', '件']]) +
      ledgerHTML(rows) + '</div>' + footHTML(btn('去企微看后续', ' data-next block'));
  }

  /* ==========================================================
     页面：老板看板（电脑窗口）
     ========================================================== */
  function rTrace() {
    var s = ST[0], c = s.colors[0];
    var nodes = TRACE.map(function (t, i) {
      var on = i === state.trace;
      return '<button type="button" class="pc-tl-node' + (on ? ' on' : '') + '" data-act="trace" data-i="' + i + '"><span class="pc-tl-dot" style="--tone:' + GROUPS[t.tone].color + '">' + svg(t.icon, 'sm') + '</span>' +
        '<span class="pc-tl-main"><span class="pc-tl-at">' + t.at + '</span><b>' + t.who + '</b><span>' + t.what + '</span>' + (on ? '<em>' + t.ref + '</em>' : '') + '</span></button>';
    }).join('');
    return pcShell('trace', '', '',
      '<section class="pc-card pc-hero"><div class="pc-prod-visual">' + gm(s.type, c.cloth, 'lg') + '</div>' +
      '<div class="pc-hero-main"><b>' + s.name + '</b><span class="pc-mute">' + c.name + ' / M · ' + s.material + '</span>' +
      '<div class="pc-hero-stock"><div><b>8</b><span>采购入库</span></div><div><b>3</b><span>调往滨江店</span></div><div><b>1</b><span>已售出</span></div><div><b>7</b><span>现存</span></div></div>' +
      '<dl class="pc-kv"><dt>款号</dt><dd>' + s.id + '</dd><dt>吊牌码</dt><dd>' + skuCode(s, c, 'M') + '</dd><dt>零售价</dt><dd>' + money(s.price) + '</dd></dl></div>' +
      '<div class="pc-hero-label"><div class="pc-mini-label">' + labelHTML(s, c, 'M') + '</div><span class="pc-mute">扫的就是这张</span></div></section>' +
      '<section class="pc-card"><header><h3>这个吊牌码经过的每一站</h3><span class="pc-mute">点任一节点，亮出它对应的单据</span></header><div class="pc-tl">' + nodes + '</div></section>',
      pcBtn('看经营看板', ' data-next', ' primary'), '扫吊牌码或输入款号，就能调出这一串');
  }
  function rBoard() {
    var max = Math.max.apply(null, BD.days.map(function (d) { return d.v; }));
    var bars = BD.days.map(function (d) { var last = d === BD.days[BD.days.length - 1]; return '<div class="pc-bar-item' + (last ? ' on' : '') + '"><i style="height:' + Math.round(d.v / max * 100) + '%"></i><span>' + d.d.slice(3) + '</span></div>'; }).join('');
    var smax = BD.staff[0].v;
    return pcShell('工作台', '', '',
      '<section class="pc-card pc-kpis">' + BD.kpi.map(function (k) { return '<div class="pc-kpi"><b>' + k.v + '</b><span>' + k.l + '</span><em>' + k.d + '</em></div>'; }).join('') + '</section>' +
      '<div class="pc-row3">' +
        card('近 14 天营收 · 千元', '<div class="pc-bars">' + bars + '</div>', '<span class="pc-mute">今天 12/18</span>') +
        card('门店排行 · 今日', '<div class="pc-rank">' + BD.stores.map(function (x, i) { return '<div class="pc-rank-row"><em>' + (i + 1) + '</em><b>' + x.name + '</b><div class="pc-rank-bar"><i style="width:' + x.pct + '%"></i></div><span>' + money(x.v) + ' · ' + x.n + ' 单</span></div>'; }).join('') + '</div>', '<span class="pc-mute">4 家门店</span>') +
        card('店员业绩 · 今日 Top 5', '<div class="pc-rank is-staff">' + BD.staff.map(function (x) { return '<div class="pc-rank-row">' + ava(x, 'sm') + '<b>' + x.name + '</b><div class="pc-rank-bar"><i style="width:' + Math.round(x.v / smax * 100) + '%"></i></div><span>' + money(x.v) + '</span></div>'; }).join('') + '</div>', '<span class="pc-mute">按扫码开单记</span>') +
      '</div>' +
      '<div class="pc-row3">' +
        card('私域漏斗 · 近 90 天', '<div class="pc-funnel">' + BD.funnel.map(function (f) { return '<div class="pc-fn-row"><span>' + f.l + '</span><div class="pc-fn-bar"><i style="width:' + f.pct + '%"></i></div><b>' + num(f.v) + '</b><em>' + f.pct + '%</em></div>'; }).join('') + '</div>', '<span class="pc-mute">支付 → 加微 → 复购</span>') +
        card('库存', '<div class="pc-stocklist">' + BD.stock.map(function (x) { return '<div><span>' + x.l + '</span><b>' + x.v + '</b><em>' + x.d + '</em></div>'; }).join('') + '</div>', '<span class="pc-mute">按件</span>') +
        card('动销提醒', '<div class="pc-alerts">' + BD.alerts.map(function (a) { return '<div class="pc-alert ' + a.tone + '">' + svg(a.tone === 'warn' ? 'alert' : 'tick', 'sm') + '<div><b>' + a.t + '</b><span>' + a.s + '</span></div></div>'; }).join('') + '</div>', '<span class="pc-mute">按售罄率</span>') +
      '</div>',
      pcBtn('回到第一屏', ' data-act="restart"', ' primary'), '如故后台已有经营看板；这里加了门店、店员业绩，和「支付 → 加微 → 复购」的漏斗 · 数字都是演示数据');
  }

  var PAGES = {
    'buy-today': rBuyToday, 'buy-shoot': rBuyShoot, 'buy-review': rBuyReview, 'buy-photos': rBuyPhotos, 'buy-submit': rBuySubmit,
    'wh-inbox': rWhInbox, 'wh-check': rWhCheck, 'wh-done': rWhDone,
    'hq-price': rHqPrice, 'hq-label': rHqLabel, 'hq-listed': rHqListed,
    'tr-pack': rTrPack, 'tr-receive': rTrReceive,
    'sale-today': rSaleToday, 'sale-scan': rSaleScan, 'sale-qr': rSaleQr, 'cust-pay': rCustPay, 'cust-add': rCustAdd, 'sale-done': rSaleDone,
    'boss-trace': rTrace, 'boss-board': rBoard
  };

  /* ==========================================================
     企微侧边栏：电脑版企微窗口 + 副驾面板
     来自同一套演示框架；副驾面板按如故真实版式重画，窗口、聊天和 AI 输出都是预写的演示。
     ========================================================== */
  var WX_W = 772, WX_H = 580;
  var WX_BUSY = ['正在读待办和订单…', '正在翻顾客记忆…', '正在判断时机…', '正在斟酌话术…'];
  function wxShot() { return document.body.classList.contains('shot-phone') || document.body.classList.contains('shot-win'); }
  function wxScript() { return WX.panel.scripts[state.wxAlt ? 1 : 0]; }
  function wxDrafting() { return state.wx === 'reply'; }
  function wxHasScript() { var ph = state.wxPhase; return ph === 'ready' || ph === 'sent' || ph === 'delivered'; }
  function wxChev() { return '<svg class="cx-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>'; }
  function wxAva(a) { return '<span class="wx-ava" style="background:' + a.bg + ';color:' + a.fg + '">' + a.ini + '</span>'; }
  function wxToast(msg) {
    wxToastEl.textContent = msg; wxToastEl.classList.add('on');
    clearTimeout(wxToastT); wxToastT = setTimeout(function () { wxToastEl.classList.remove('on'); }, 2200);
  }
  function wxReset(step) {
    clearTimeout(wxAutoT); wxToken += 1;
    state.wx = step.wx || null;
    state.wxPhase = 'idle';
    state.wxOpen = !!step.wx && step.wx !== 'open';
    state.wxTab = step.wx === 'recommend' ? 'rec' : 'follow';
    state.wxAlt = false; state.wxMem = null; state.wxCards = [];
    state.wxBusy = ''; state.wxProg = 0; state.wxScroll = 0;
    state.wxRecOpen = step.wx === 'open';
    /* 截图模式没人点「洞察」：直接出起草完、卡片已发的状态 */
    if (SHOT) {
      if (step.wx === 'reply') state.wxPhase = 'sent';
      if (step.wx === 'recommend') { state.wxCards = [WX.panel.recs[0]]; state.wxPhase = 'card'; }
    }
    if (step.wx === 'open') {
      if (wxShot()) { state.wxOpen = true; return; }
      wxAutoT = setTimeout(function () {
        if (curStep() !== step) return;
        state.wxOpen = true; wxPaint(true, true);
      }, reduceMotion() ? 200 : 900);
    }
  }
  function wxAnchorTop() {
    var host = $('#cxScroll'), target = null;
    if (state.wx === 'reply' && state.wxPhase !== 'idle') target = $('.cx-insight', host);
    if (!host || !target) return 0;
    return Math.max(0, target.getBoundingClientRect().top - host.getBoundingClientRect().top - 9);
  }
  function wxTop(sel) {
    var host = $('#cxScroll'), t = $(sel, host);
    if (host && t) host.scrollTop = Math.max(0, t.getBoundingClientRect().top - host.getBoundingClientRect().top - 9);
  }
  function wxMount() {
    var sc = $('#cxScroll');
    if (sc) sc.scrollTop = wxAnchorTop();
    var ms = $('#wxMsgs');
    if (ms) ms.scrollTop = ms.scrollHeight;
  }
  function wxPaint(fresh, slide) {
    if (slide && !reduceMotion()) { wxBody.classList.add('cx-in'); setTimeout(function () { wxBody.classList.remove('cx-in'); }, 450); }
    if (wxShot() || curStep().page !== 'wx') return;
    var keep = fresh ? null : state.wxScroll, before = $('#cxScroll');
    var stick = !!before && before.scrollTop + before.clientHeight >= before.scrollHeight - 1;
    wxBody.classList.remove('enter');
    wxBody.innerHTML = wxWindowHTML();
    var sc = $('#cxScroll');
    if (!sc) return;
    sc.scrollTop = state.wxPhase === 'busy' || stick ? sc.scrollHeight : (keep === null ? wxAnchorTop() : keep);
    var ms = $('#wxMsgs');
    if (ms) ms.scrollTop = ms.scrollHeight;
  }
  function wxInsight() {
    if (state.wxPhase === 'busy') return;
    var tk = ++wxToken, i = 0, ms = reduceMotion() ? 260 : 640;
    state.wxPhase = 'busy';
    var tick = function () {
      if (tk !== wxToken || curStep().page !== 'wx') return;
      if (i < WX_BUSY.length) { state.wxBusy = WX_BUSY[i]; state.wxProg = i; i += 1; wxPaint(); setTimeout(tick, i === 1 ? 380 : ms); }
      else { state.wxBusy = ''; state.wxPhase = 'ready'; state.wxProg = 4; wxPaint(true); }
    };
    tick();
  }
  function wxAction(t) {
    var act = t.getAttribute('data-wx'), i;
    if (act === 'toggle') { clearTimeout(wxAutoT); state.wxOpen = !state.wxOpen; wxPaint(true, state.wxOpen); return; }
    if (act === 'tab') { state.wxTab = t.getAttribute('data-tab'); wxPaint(true); return; }
    if (act === 'insight') { wxInsight(); return; }
    if (act === 'swap') { state.wxAlt = !state.wxAlt; wxPaint(); return; }
    if (act === 'drop') { state.wxPhase = 'idle'; state.wxAlt = false; wxPaint(true); wxToast('已收起这段话术'); return; }
    if (act === 'send') { state.wxPhase = 'sent'; wxPaint(); return; }
    if (act === 'chat-send') { if (state.wxPhase !== 'sent') return; state.wxPhase = 'delivered'; wxPaint(); return; }
    if (act === 'card') { i = +t.getAttribute('data-i'); state.wxCards.push(WX.panel.recs[i]); state.wxPhase = 'card'; wxPaint(); return; }
    if (act === 'mem') { state.wxMem = t.getAttribute('data-mem'); wxPaint(); return; }
    if (act === 'modal-close') { state.wxMem = null; wxPaint(); return; }
    if (act === 'record') { state.wxRecOpen = !state.wxRecOpen; wxPaint(true); if (state.wxRecOpen) wxTop('.cx-record'); return; }
    if (act === 'next') { go(cur + 1); return; }
    if (act === 'rec') { go(indexOfStep('wx-restock')); return; }
    wxToast(t.getAttribute('data-msg') || '演示里只给提示');
  }
  function wxWindowHTML() {
    var st = WX.staff.clerk;
    return '<div class="wx-titlebar"><i class="wx-light r"></i><i class="wx-light y"></i><i class="wx-light g"></i><b>企业微信</b></div>' +
      '<div class="wx-main' + (state.wxOpen ? '' : ' no-cx') + '">' +
      '<nav class="wx-rail">' + wxAva(st) +
      '<button type="button" class="wx-ric on" data-wx="hint" data-msg="会话">' + svg('inbox', 'sm') + '</button>' +
      '<button type="button" class="wx-ric" data-wx="hint" data-msg="通讯录">' + svg('users', 'sm') + '</button>' +
      '<button type="button" class="wx-ric" data-wx="hint" data-msg="工作台">' + svg('grid', 'sm') + '</button>' +
      '<span class="wx-org">' + st.org.slice(0, 2) + '</span></nav>' +
      '<aside class="wx-list"><div class="wx-search">' + svg('search', 'sm') + '搜索</div>' +
      WX.list.map(function (it, i) {
        return '<button type="button" class="wx-item' + (i === 0 ? ' on' : '') + '" data-wx="hint" data-msg="演示里只看当前这位顾客">' + wxAva(it) +
          '<span class="wx-item-main"><span class="wx-item-top"><b>' + esc(it.name) + '</b><i>' + it.time + '</i></span><span class="wx-item-pre">' + esc(it.preview) + '</span></span></button>';
      }).join('') + '</aside>' +
      '<section class="wx-chat"><header class="wx-chat-head"><b>' + esc(WX.contact.name) + '</b><span class="wx-et">@企业微信</span>' +
      '<button type="button" class="wx-cop' + (state.wxOpen ? ' on' : '') + (state.wx === 'open' && !state.wxOpen ? ' pulse' : '') + '" data-wx="toggle" title="展开或收起副驾">' + svg('spark', 'sm') + '副驾</button></header>' +
      '<div class="wx-msgs" id="wxMsgs">' + wxMsgsHTML() + '</div>' + wxComposerHTML() + '</section>' +
      (state.wxOpen ? '<aside class="cx">' + wxPanelHTML() + '</aside>' : '') + '</div>';
  }
  function wxMsgsHTML() {
    var st = WX.staff.clerk, step = state.wx, ph = state.wxPhase, reply = wxScript(), h = '';
    var list = WX.chat.base.slice();
    if (step === 'recommend' || (wxDrafting() && ph === 'delivered')) list.push({ me: reply });
    state.wxCards.forEach(function (c) { list.push({ card: c }); });
    list.forEach(function (m) {
      if (m.t) { h += '<div class="wx-time">' + m.t + '</div>'; return; }
      if (m.card) {
        h += '<div class="wx-row me"><div class="wx-card"><div class="wx-card-img">' + (m.card.gm ? gm(m.card.gm[0], m.card.gm[1], 'd-card-gm') : '') + '<span>' + esc(m.card.card) + '</span></div><b>' + esc(m.card.card) + '</b><div class="wx-card-foot"><i></i>' + esc(m.card.sub) + '</div></div>' + wxAva(st) + '</div>';
        return;
      }
      var mine = !!m.me;
      h += '<div class="wx-row' + (mine ? ' me' : '') + '">' + (mine ? '' : wxAva(WX.contact)) + '<div class="wx-bub">' + esc(mine ? m.me : m.c) + '</div>' + (mine ? wxAva(st) : '') + '</div>';
    });
    return h;
  }
  function wxComposerHTML() {
    var draft = state.wxPhase === 'sent' ? wxScript() : '';
    return '<div class="wx-composer"><div class="wx-tools">' + ['image', 'box', 'layers', 'phone'].map(function (n) { return '<button type="button" class="wx-tool" data-wx="hint" data-msg="演示里只给提示">' + svg(n, 'sm') + '</button>'; }).join('') + '</div>' +
      '<div class="wx-input' + (draft ? '' : ' ph') + '">' + esc(draft || '输入消息…') + '</div>' +
      '<div class="wx-sendrow"><span>Enter 发送，Shift + Enter 换行</span><button type="button" class="wx-sendbtn' + (draft ? ' ready' : '') + '" data-wx="chat-send"' + (draft ? '' : ' disabled') + '>发送(S)</button></div></div>';
  }
  function wxPanelHTML() {
    return '<div class="cx-tabs"><span class="cx-brand">' + esc(WX.brand) + '</span>' +
      '<button type="button" class="cx-tab' + (state.wxTab === 'follow' ? ' on' : '') + '" data-wx="tab" data-tab="follow">跟进</button>' +
      '<button type="button" class="cx-tab' + (state.wxTab === 'rec' ? ' on' : '') + '" data-wx="tab" data-tab="rec">推荐</button>' +
      '<button type="button" class="cx-refresh" data-wx="hint" data-msg="演示里内容是预写的" title="刷新任务与画像">' + svg('replay', 'sm') + '</button></div>' +
      '<div class="cx-scroll" id="cxScroll">' + (state.wxTab === 'rec' ? cxRecHTML() : cxFollowHTML()) + '</div>';
  }
  function cxChip(text, taboo) { return '<button type="button" class="cx-chip' + (taboo ? ' taboo' : '') + '"' + (taboo ? '' : ' data-wx="hint" data-msg="演示里只给提示"') + '>' + esc(text) + '</button>'; }
  function cxTaskHTML(task) {
    return '<div class="cx-curtask"><div class="cx-curtask-head"><span class="cx-kind">' + task.kind + '</span><span class="cx-curtask-who">' + task.who + '</span><span class="cx-curtask-title">' + esc(task.title) + '</span></div>' +
      (task.acts ? '<div class="cx-curtask-acts">' + task.acts.map(function (a) { return '<button type="button" class="cx-mini" data-wx="' + a.act + '">' + a.label + '</button>'; }).join('') + '<button type="button" class="cx-mini plain" data-wx="hint" data-msg="演示里不真的忽略">忽略</button></div>' : '') + '</div>';
  }
  function cxFollowHTML() {
    var p = WX.panel, h;
    var hideStatus = state.wx === 'reply' && wxHasScript();
    h = hideStatus ? '' : '<div class="cx-statusline' + (state.wxPhase === 'busy' ? ' busy' : '') + '">' + svg('spark', 'xs') + '<span>' + (state.wxPhase === 'busy' ? state.wxBusy : p.stats) + '</span></div>';
    if (state.wx === 'open') h += '<button type="button" class="cx-others-bar" data-wx="hint" data-msg="演示里只看当前这位顾客">另有 ' + p.others.n + ' 位客户正在等你' + wxChev() + '</button>';
    if (state.wx === 'open') h += cxTaskHTML(p.tasks.open);
    if (state.wx === 'recommend') h += cxTaskHTML(p.tasks.restock);
    h += cxIdentityHTML();
    if (wxDrafting()) h += cxInsightHTML() + cxActionHTML();
    if (!wxDrafting() || state.wxPhase === 'idle' || state.wxPhase === 'dropped') h += cxRecordHTML();
    if (state.wx === 'reply' || state.wx === 'recommend') h += '<p class="cx-foot">发送经企微客户端逐条人工确认</p>';
    return h + (state.wxMem ? cxModalHTML() : '');
  }
  function cxIdentityHTML() {
    var pf = WX.panel.profile;
    return '<header class="cx-card cx-identity"><div class="cx-card-head"><span class="cx-card-title">全景画像</span><span class="cx-card-sub">更新于 ' + pf.updated + '</span></div>' +
      '<div class="cx-identity-row"><div class="cx-avatar">' + WX.contact.ini + '</div><div class="cx-id-main">' +
      '<div class="cx-id-namerow"><span class="cx-name">' + esc(WX.contact.name) + '</span><span class="intent-badge intent-' + pf.intent + '">' + pf.intentLabel + '</span></div>' +
      '<div class="cx-trip">' + pf.trip.join(' · ') + '</div></div></div>' +
      '<p class="cx-profile-para">' + esc(pf.summary) + '</p>' +
      (pf.taboos.length ? '<div class="cx-taboo-chips">' + pf.taboos.map(function (id) { var m = wxMemory(id); return m ? '<button type="button" class="cx-chip taboo" data-wx="mem" data-mem="' + m.id + '">' + esc(m.subject) + '</button>' : ''; }).join('') + '</div>' : '') + '</header>';
  }
  function cxInsightHTML() {
    var ins = WX.panel.insight, ph = state.wxPhase, prog, h, brief;
    var ready = ph === 'ready' || ph === 'sent' || ph === 'delivered';
    prog = ready ? 4 : (ph === 'busy' ? state.wxProg : 0);
    brief = ins.brief.slice(0, Math.ceil(ins.brief.length * (prog >= 4 ? 1 : prog / 5)));
    h = '<section class="cx-card cx-insight"><div class="cx-card-head"><span class="cx-card-title">实时心理洞察</span>' +
      (prog >= 2 ? '<span class="cx-intent-pill">她在问 · ' + ins.intent + '</span>' : '<span class="cx-card-sub">' + (ph === 'busy' && state.wxBusy ? state.wxBusy : '还没读到她的意图') + '</span>') + '</div>';
    if (prog >= 2) {
      h += '<div class="cx-psych">' + ins.meters.map(function (m) {
        return '<div class="cx-psych-cell' + (m.hot ? ' hot' : '') + '"><div class="cx-psych-top"><i>' + m.label + '</i><b>' + m.v.toFixed(1) + ' ' + m.word + '</b></div><div class="cx-bar"><i style="width:' + Math.round(m.v * 100) + '%"></i></div></div>';
      }).join('') + '</div>';
      h += '<p class="cx-brief">' + esc(brief) + (prog < 4 ? '<i class="cx-caret"></i>' : '') + '</p>';
    }
    if (ready) h += '<div class="cx-refs"><span class="cx-refs-key">依据</span><span class="cx-refs-chips">' + ins.refs.map(function (r) { return cxChip(r, false); }).join('') + '</span><span class="cx-chev cx-refs-chevron"></span></div>';
    return h + '</section>';
  }
  function cxActionHTML() {
    var p = WX.panel, ph = state.wxPhase, busy = ph === 'busy', hasScript = wxHasScript(), pasted = !(ph === 'idle' && state.wx === 'reply');
    var h = '<section class="cx-card cx-action"><div class="cx-card-head"><span class="cx-card-title">即时应答与话术</span><span class="cx-card-sub">实时分析</span></div>' +
      '<div class="cx-paste-box' + (pasted ? '' : ' ph') + '">' + esc(pasted ? p.paste : '把她刚说的话贴进来；不贴就按最近的会话判断') + '</div>';
    if (!hasScript) {
      h += '<div class="cx-acts"><button type="button" class="cx-primary insight' + '" data-wx="insight"' + (busy ? ' disabled' : '') + '>' +
        '<svg class="cx-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>' + (busy ? '正在起草…' : '洞察') + '</button></div>';
    }
    if ((busy && state.wxProg >= 3) || hasScript) {
      h += '<div class="cx-payload' + (hasScript ? '' : ' streaming') + '"><div class="cx-payload-head"><span class="cx-kind accent">话术</span><span class="cx-payload-meta">AI 起草</span></div>' +
        '<p class="cx-payload-body">' + (hasScript ? esc(wxScript()) : '正在斟酌…') + '</p>';
      if (hasScript) {
        h += '<div class="cx-payload-acts"><button type="button" class="cx-send" data-wx="send"' + (ph !== 'ready' ? ' disabled' : '') + '>' + (ph === 'ready' ? '发送' : '已递出') + '</button>' +
          '<button type="button" class="cx-text-btn" data-wx="swap">换一版</button><button type="button" class="cx-text-btn" data-wx="drop">不用</button></div>';
      }
      h += '</div>';
    }
    if (ph === 'sent') h += '<div class="cx-status">已递出，请在企微客户端内确认发送</div>';
    return h + '</section>';
  }
  function wxMemory(id) { return WX.panel.memories.filter(function (m) { return m.id === id; })[0] || null; }
  function cxRecordHTML() {
    var p = WX.panel, open = !!state.wxRecOpen, mems = p.memories, n = mems.length;
    var pending = mems.filter(function (m) { return m.status === 'NEEDS_REVIEW'; }).length;
    var meta = !open && pending ? n + ' 条记忆' : p.counts.sessions + ' 次会话 · ' + p.counts.orders + ' 单 · ' + n + ' 条记忆';
    var h = '<section class="cx-record' + (open ? ' open' : '') + '"><button type="button" class="cx-record-head" data-wx="record" aria-expanded="' + String(open) + '">' +
      '<span class="cx-card-title">客户动态记忆</span><span class="cx-record-meta">' + meta + '</span>' + (!open && pending ? '<span class="memory-flag">待确认</span>' : '') + '<span class="cx-chev cx-record-chevron"></span></button>';
    if (open) {
      h += '<div class="cx-record-body"><div class="cx-subhead"><b>记忆</b><span>' + n + ' 条</span></div>' + mems.map(function (m) {
        return '<div class="memory' + (m.type === '禁忌' ? ' taboo' : '') + '">' +
          '<button type="button" class="memory-main" data-wx="mem" data-mem="' + m.id + '"><span class="memory-type">' + m.type + '</span>' +
          '<span class="memory-text"><b>' + esc(m.subject) + '</b> ' + esc(m.content) + (m.locked ? '<span class="lock">已锁</span>' : '') + '</span>' +
          (m.status === 'NEEDS_REVIEW' ? '<span class="memory-flag">待确认</span>' : '') + '<span class="cx-chev memory-chevron"></span></button></div>';
      }).join('') + '</div>';
    }
    return h + '</section>';
  }
  function cxModalHTML() {
    var m = wxMemory(state.wxMem);
    if (!m) return '';
    return '<div class="cx-modal" data-wx="modal-close"><div class="cx-modal-card" role="dialog" aria-modal="true">' +
      '<div class="cx-modal-head"><span class="memory-type' + (m.type === '禁忌' ? ' taboo' : '') + '">' + m.type + '</span><b class="cx-modal-subject">' + esc(m.subject) + '</b>' +
      '<button type="button" class="cx-modal-close" data-wx="modal-close" aria-label="关闭">×</button></div>' +
      '<div class="cx-modal-meta"><span class="cx-modal-state">已生效</span>' + (m.locked ? '<span class="lock">已锁</span>' : '') + '<span>' + m.source + '</span></div>' +
      '<p class="cx-modal-content">' + esc(m.content) + '</p>' + (m.note ? '<p class="cx-modal-note">' + esc(m.note) + '</p>' : '') +
      (m.excerpt ? '<blockquote class="cx-modal-excerpt"><span class="cx-modal-excerpt-label">来源摘录</span>' + esc(m.excerpt) + '</blockquote>' : '') +
      '<div class="cx-modal-foot">首次记录 ' + m.first + ' · 更新于 ' + m.updated + ' · 置信 ' + m.conf + '%</div></div></div>';
  }
  function cxRecHTML() {
    var p = WX.panel, cards = state.wxCards, sent = cards.length ? cards[cards.length - 1] : null;
    return (state.wx === 'recommend' ? cxTaskHTML(p.tasks.restock) : '') + '<section class="cx-recommend"><div class="cx-card-title">推荐</div>' + p.recs.map(function (r, i) {
      var is = cards.indexOf(r) >= 0;
      return '<div class="cx-row">' + (r.gm ? gm(r.gm[0], r.gm[1], 'xs') : '<span class="cx-row-kind">' + r.kind + '</span>') + '<span class="cx-row-name">' + esc(r.name) + '</span><span class="cx-row-right">' + esc(r.right) + '</span>' +
        '<button type="button" class="cx-act"' + (is ? ' disabled' : '') + ' data-wx="card" data-i="' + i + '">' + (is ? '已递出' : r.act) + '</button>' +
        '<span class="cx-row-why">' + esc(r.why) + '</span></div>';
    }).join('') + '<button type="button" class="cx-add" data-wx="hint" data-msg="演示里不真的搜索">＋ 搜别的商品</button>' +
      (sent ? '<div class="cx-status">已递出「' + esc(sent.name) + '」，请在企微客户端内确认</div>' : '') + '</section>';
  }

  /* ==========================================================
     外壳：渲染、路由、步骤条、主讲面板、解说、自动播放
     ========================================================== */
  var stage = $('#stage'), device = $('#device'), deviceWrap = $('#deviceWrap'), app = $('#app');
  var panelIn = $('#panelIn'), groups = $('#groups'), overview = $('#overview'), ovHost = $('#ovHost');
  var toastEl = $('#toast'), genWait = $('#genWait'), genLab = $('#genLab');
  var wxWrap = $('#wxWrap'), wxWin = $('#wxwin'), wxBody = $('#wxBody'), wxToastEl = $('#wxToast');
  var pcWrap = $('#pcWrap'), pcWin = $('#pcwin'), pcBody = $('#pcBody'), pcToastEl = $('#pcToast');
  var theatre = $('.theatre');
  var PC_W = 960, PC_H = 600;
  var wxToastT = 0, wxAutoT = 0, wxToken = 0;
  var params = new URLSearchParams(location.search);
  var SHOT = params.has('shot');
  var cur = 0, toastT = 0, pcToastT = 0, genToken = 0, seqTimers = [];
  document.title = B.mark + ' · ' + B.line;
  $('#brandMark').textContent = B.mark; $('#brandLine').textContent = B.line;
  $('.ov-head h2').textContent = '从采购到复购 · ' + STEPS.length + ' 屏 · ' + GROUPS.length + ' 组';

  function curStep() { return STEPS[cur]; }
  function indexOfStep(id) { for (var i = 0; i < STEPS.length; i++) if (STEPS[i].id === id) return i; return -1; }
  function frameOf(step) { return step.frame || 'phone'; }
  /* 提示贴在当前画面上：手机、企微窗口、后台窗口各有一个 */
  function pcToast(msg) {
    pcToastEl.textContent = msg; pcToastEl.classList.add('on');
    clearTimeout(pcToastT); pcToastT = setTimeout(function () { pcToastEl.classList.remove('on'); }, 2200);
  }
  function toast(msg) {
    var fr = frameOf(curStep());
    if (fr === 'wx') { wxToast(msg); return; }
    if (fr === 'pc') { pcToast(msg); return; }
    toastEl.textContent = msg; toastEl.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('on'); }, 2400);
  }
  function after(ms, fn) { var id = setTimeout(fn, SHOT ? 0 : ms); seqTimers.push(id); return id; }
  function clearSeq() { seqTimers.forEach(clearTimeout); seqTimers = []; genToken += 1; genWait.classList.remove('on'); }
  function wait(label, ms, done) {
    genToken += 1; var tk = genToken;
    genLab.textContent = label; genWait.classList.add('on');
    after(ms, function () { if (tk !== genToken) return; genWait.classList.remove('on'); done(); });
  }
  function autoSeq(fn, stepMs) { var tk = genToken; stepMs.forEach(function (ms, i) { after(ms, function () { if (tk === genToken) fn(i); }); }); }

  /* 时钟 */
  function tickClock() {
    var d = new Date(), label = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    $$('.status .time').forEach(function (el) { el.textContent = label; });
  }
  setInterval(tickClock, 15000);

  /* 进入一屏：画面里的状态从头来 */
  function resetStep(step) {
    clearSeq();
    switch (step.id) {
      case 'buy-shoot': state.shoot = false; break;
      case 'buy-review': state.fixQty = false; state.fixPrice = false; break;
      case 'buy-photos': state.photos = 5; state.photoSet = { '0-0': 1, '0-1': 1, '0-2': 1, '1-0': 1, '1-1': 1 }; break;
      case 'buy-submit': state.submitted = false; break;
      case 'wh-check': recvReset(); break;
      case 'hq-price': state.prices = [null, null, null, null, null]; state.priceSel = 0; break;
      case 'hq-label': state.labelIdx = 0; state.printN = 0; state.printing = false; break;
      case 'tr-pack': state.packed = 0; state.shipped = false; break;
      case 'tr-receive': state.rcv = 0; state.received = false; break;
      case 'sale-scan': state.cart = 0; break;
      case 'cust-pay': state.pay = 'idle'; break;
      case 'cust-add': state.added = false; break;
      case 'sale-done': state.delivered = false; break;
      case 'boss-trace': state.trace = 5; break;
    }
    /* 截图模式没人点：从走到一半的状态出图 */
    if (SHOT) {
      if (step.id === 'tr-pack') state.packed = 4;
      if (step.id === 'tr-receive') state.rcv = 24;
      if (step.id === 'sale-scan') state.cart = 2;
    }
  }
  function applyStep(step, dir) {
    resetStep(step);
    wxReset(step);
    render();
    device.setAttribute('data-dir', dir || 'fwd');
    /* 有的画面自己会往前走：扫一件勾一件、逐件扫码、扫三件吊牌 */
    if (!SHOT) {
      if (step.id === 'tr-pack') autoSeq(function () { state.packed = Math.min(TR.rows.length, state.packed + 1); paintProgress('pkN', 'pkBar', state.packed, TR.rows.length); if (state.packed === TR.rows.length) refresh(); }, [700, 1500, 2300, 3100, 3900, 4700]);
      if (step.id === 'tr-receive') autoSeq(function () { state.rcv = Math.min(40, state.rcv + 8); paintProgress('rcN', 'rcBar', state.rcv, 40); }, [500, 1100, 1700, 2300, 2900]);
      if (step.id === 'sale-scan') autoSeq(function () { state.cart = Math.min(3, state.cart + 1); refresh(); }, [700, 1900, 3100]);
    }
  }
  function paintProgress(nId, barId, v, total) {
    var n = $('#' + nId), b = $('#' + barId);
    if (n) n.textContent = v;
    if (b) b.style.width = Math.round(v / total * 100) + '%';
  }

  function render() {
    var step = curStep(), fr = frameOf(step);
    if (fr === 'phone') {
      app.innerHTML = PAGES[step.page]();
      pcBody.innerHTML = '';
    } else {
      app.innerHTML = '';
      if (fr === 'wx') { wxBody.classList.remove('enter'); void wxBody.offsetWidth; wxBody.classList.add('enter'); wxBody.innerHTML = wxWindowHTML(); }
      else { pcBody.classList.remove('enter'); void pcBody.offsetWidth; pcBody.classList.add('enter'); pcBody.innerHTML = PAGES[step.page](); }
    }
    tickClock();
  }
  /* 画面内状态变了：重绘，不换步骤 */
  function refresh() {
    var step = curStep(), fr = frameOf(step);
    if (fr === 'phone') { var sc = $('.body', app), top = sc ? sc.scrollTop : 0; render(); sc = $('.body', app); if (sc) sc.scrollTop = top; }
    else if (fr === 'wx') wxPaint();
    else { pcBody.innerHTML = PAGES[step.page](); }
    playNarration();
  }

  /* 步骤条 */
  function updateStepper() {
    var s = curStep();
    document.documentElement.style.setProperty('--accent', GROUPS[s.g].color);
    $$('.dot', groups).forEach(function (d) { var i = +d.dataset.i; d.className = 'dot' + (i < cur ? ' done' : '') + (i === cur ? ' now' : ''); });
    $$('.sg', groups).forEach(function (g) { g.classList.toggle('is-now', +g.dataset.g === s.g); });
    $('#trackName').textContent = s.cap;
    $('#trackIdx').textContent = (cur + 1) + ' / ' + STEPS.length;
    $('#prevBtn').disabled = cur === 0;
    $('#nextBtn').disabled = cur === STEPS.length - 1;
  }
  function buildStepper() {
    groups.innerHTML = GROUPS.map(function (g, gi) {
      return '<div class="sg" data-g="' + gi + '"><div class="sg-dots">' + STEPS.map(function (s, i) { return s.g === gi ? '<button type="button" class="dot" data-i="' + i + '" aria-label="' + esc(s.cap) + '"></button>' : ''; }).join('') + '</div><span class="sg-name">' + g.name + '</span></div>';
    }).join('');
  }

  /* 主讲面板：按环节快跳 + 这一屏的说明 + 解说词 */
  function paintPanel() {
    var s = curStep();
    panelIn.style.setProperty('--accent', GROUPS[s.g].color);
    panelIn.innerHTML =
      '<div class="jump" aria-label="按环节查看">' + GROUPS.map(function (g, gi) {
        var first = STEPS.filter(function (x) { return x.g === gi; })[0];
        return '<button type="button" class="jump-btn' + (s.g === gi ? ' on' : '') + '" data-jump="' + gi + '"><span class="jump-role">' + g.name + '</span><span class="jump-name">' + esc(first.who ? P[first.who].name : (gi === 2 ? '何蕾' : gi === 6 ? '沈总' : '苏晴')) + '</span></button>';
      }).join('') + '</div>' +
      '<h1 class="p-title">' + esc(s.title) + '</h1><p class="p-lead">' + esc(s.lead) + '</p>' +
      (s.behind && s.behind.length ? '<h2 class="p-sub">幕后</h2><ul class="p-list">' + s.behind.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="tags">' + s.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' + narrationHTML();
    updateNarrationUI();
  }
  function buildOverview() {
    ovHost.innerHTML = STEPS.map(function (s) {
      return '<button type="button" class="ov-card' + (frameOf(s) === 'phone' ? '' : ' is-win') + '" data-ov="' + s.id + '"><img src="assets/previews/' + s.id + '.png" alt="" onerror="this.classList.add(\'miss\')"><span>' + esc(s.cap) + '</span></button>';
    }).join('');
  }

  /* 版面：手机、企微窗口、后台窗口都按可用高度缩放 */
  function layout() {
    var story = stage.dataset.view === 'story', s = 1;
    var fr = frameOf(curStep()), isPhone = fr === 'phone', wrap = fr === 'wx' ? wxWrap : pcWrap, win = fr === 'wx' ? wxWin : pcWin;
    var W = fr === 'wx' ? WX_W : PC_W, H = fr === 'wx' ? WX_H : PC_H, MIN = 0.42;
    deviceWrap.hidden = !isPhone; wxWrap.hidden = fr !== 'wx'; pcWrap.hidden = fr !== 'pc';
    theatre.classList.toggle('is-win', !isPhone);
    /* 截图模式只出画面本身：手机，或者电脑窗口 */
    if (SHOT) return;
    document.documentElement.classList.toggle('story-locked', story);
    document.documentElement.classList.toggle('short', story && window.innerHeight < 760);
    if (!story) {
      overview.hidden = false;
      deviceWrap.style.width = ''; deviceWrap.style.height = ''; device.style.transform = '';
      wxWrap.style.width = ''; wxWrap.style.height = ''; wxWin.style.transform = '';
      pcWrap.style.width = ''; pcWrap.style.height = ''; pcWin.style.transform = '';
      return;
    }
    if (device.parentElement !== deviceWrap) deviceWrap.appendChild(device);
    var barH = $('.bar').offsetHeight, stepH = $('.stepper').offsetHeight, hintH = $('.hint').offsetHeight;
    if (isPhone) {
      if (window.innerWidth > 1120) {
        var h = window.innerHeight - barH - 54 - stepH - hintH;
        s = Math.max(MIN, Math.min(1, h / 876, ($('.theatre').clientWidth - 48) / 422));
      } else {
        var extra = 70 + barH + stepH + hintH + $('.caption').offsetHeight;
        s = Math.min(1, (window.innerWidth - 24) / 422, (window.innerHeight - extra) / 876);
        if (!(s > 0.36)) s = 0.36;
      }
      device.style.transform = 'scale(' + s + ')';
      deviceWrap.style.width = (422 * s) + 'px';
      deviceWrap.style.height = (876 * s) + 'px';
    } else {
      if (window.innerWidth > 1120) {
        var wh = window.innerHeight - barH - 34 - stepH - hintH;
        s = Math.max(MIN, Math.min(1, wh / H, ($('.theatre').clientWidth - 48) / W));
      } else {
        var wextra = 70 + barH + stepH + hintH + $('.caption').offsetHeight;
        s = Math.min(1, (window.innerWidth - 48) / W, (window.innerHeight - wextra) / H);
        if (!(s > MIN)) s = MIN;
      }
      win.style.transform = 'scale(' + s + ')';
      wrap.style.width = (W * s) + 'px';
      wrap.style.height = (H * s) + 'px';
    }
    overview.hidden = true;
  }
  function setView(v) {
    stage.dataset.view = v;
    $$('[data-view-btn]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-view-btn') === v)); });
    layout();
  }

  /* ---------- 解说：优先放预生成的音频；没有音频时用浏览器自带的语音读字幕 ---------- */
  var nar = { on: true, unlocked: false, key: '', token: 0, playing: false, rate: 1, audio: null, broken: {}, useTts: false, silent: false };
  function narReady() { return !!(NARSRC.clips && Object.keys(NARSRC.clips).length); }
  function narClip() { var k = curStep().id, c = NARSRC.clips && NARSRC.clips[k]; return c ? { key: k, text: c, file: 'assets/narration/' + k + '.mp3' } : null; }
  /* 这一屏的解说能不能真的出声：音频和浏览器语音都没有时只显示字幕 */
  function narSound() { return nar.on && nar.unlocked && !!narClip() && !nar.silent; }
  function stopNarration() {
    nar.token += 1;
    if (nar.audio) { try { nar.audio.pause(); } catch (err) {} nar.audio = null; }
    if (nar.useTts && window.speechSynthesis) window.speechSynthesis.cancel();
    nar.useTts = false;
    nar.playing = false;
  }
  function playNarration(force) {
    var clip = nar.on ? narClip() : null;
    /* 画面里的状态变了会重绘：同一屏不从头再读一遍 */
    if (clip && !force && clip.key === nar.key) { updateNarrationUI(); return; }
    stopNarration();
    if (!clip || !nar.unlocked) { nar.key = ''; updateNarrationUI(); return; }
    nar.key = clip.key; nar.silent = false;
    var tk = nar.token, done = function () { if (tk !== nar.token) return; nar.playing = false; nar.audio = null; updateNarrationUI(); scheduleAuto(); };
    if (nar.broken[clip.key]) { speakTTS(clip, tk); return; }
    var a = new Audio(clip.file);
    nar.audio = a; nar.playing = true;
    a.playbackRate = nar.rate;
    a.onended = done;
    a.onerror = function () { if (tk !== nar.token) return; nar.broken[clip.key] = true; nar.audio = null; nar.playing = false; speakTTS(clip, tk); };
    a.ontimeupdate = function () { if (tk === nar.token) paintNarProgress(a); };
    var pr = a.play();
    if (pr && pr.catch) pr.catch(function () { if (tk !== nar.token) return; nar.playing = false; nar.unlocked = false; nar.key = ''; updateNarrationUI(); scheduleAuto(); });
    updateNarrationUI();
  }
  function speakTTS(clip, tk) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) { nar.playing = false; nar.silent = true; updateNarrationUI(); scheduleAuto(); return; }
    var u = new SpeechSynthesisUtterance(clip.text);
    var zh = window.speechSynthesis.getVoices().filter(function (v) { return /^zh([-_]|$)/.test(v.lang); });
    u.lang = 'zh-CN'; u.rate = nar.rate;
    if (zh.length) u.voice = zh.filter(function (v) { return v.localService; })[0] || zh[0];
    var done = function () { if (tk !== nar.token) return; nar.playing = false; nar.useTts = false; updateNarrationUI(); scheduleAuto(); };
    u.onend = done; u.onerror = done;
    nar.useTts = true; nar.playing = true;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setTimeout(function () { if (tk === nar.token && nar.useTts) done(); }, 9000 + clip.text.length * 500);   // 个别浏览器没有中文语音时既不报错也不结束，兜个底
    updateNarrationUI();
  }
  function paintNarProgress(a) {
    var p = a && a.duration ? Math.min(1, a.currentTime / a.duration) : 0;
    var bar = $('#narProg'), cap = $('#capProg');
    if (bar) bar.style.width = (p * 100).toFixed(1) + '%';
    if (cap) cap.style.width = (p * 100).toFixed(1) + '%';
  }
  function narrationHTML() {
    if (!narReady()) return '';
    return '<section class="nar" id="narBox"><div class="nar-head"><b>' + svg('voice', 'sm') + '解说</b>' +
      '<button type="button" class="nar-replay" data-act="nar-replay">' + svg('replay', 'sm') + '重播</button></div>' +
      '<p class="nar-text" id="narText">' + esc(narClip() ? narClip().text : '这一屏没有解说词。') + '</p>' +
      '<div class="nar-bar"><i id="narProg"></i></div><p class="nar-state" id="narState"></p></section>';
  }
  function updateNarrationUI() {
    var clip = narClip(), st = $('#narState'), cap = $('#capText'), btn = $('#narBtn'), box = $('#narBox'), txt;
    if (!nar.on) txt = '解说已关，字幕仍显示';
    else if (!clip) txt = '这一屏没有解说词';
    else if (!nar.unlocked) txt = '点一下页面，解说自动开始';
    else if (nar.playing) txt = '正在朗读' + (nar.rate !== 1 ? ' · ' + nar.rate + ' 倍速' : '') + (nar.useTts || nar.broken[clip.key] ? '（浏览器语音，配音还没生成）' : '');
    else if (nar.key === clip.key) txt = '这一段读完' + (nar.rate !== 1 ? ' · ' + nar.rate + ' 倍速' : '');
    else txt = '准备中';
    if (st) st.textContent = txt;
    if (cap) cap.textContent = clip ? clip.text : '';
    if (btn) {
      btn.setAttribute('aria-pressed', String(nar.on));
      btn.disabled = !narReady();
      var lab = btn.querySelector('span');
      if (lab) lab.textContent = nar.on ? '解说 开' : '解说 关';
    }
    if (box) { box.classList.toggle('is-off', !nar.on); box.classList.toggle('is-playing', !!nar.playing); }
    paintNarProgress(nar.audio);
  }
  function setNarration(on) { nar.on = on; if (on) playNarration(); else { stopNarration(); nar.key = ''; } updateNarrationUI(); scheduleAuto(); }
  function unlockNar() { if (nar.unlocked) return; nar.unlocked = true; if (nar.on) playNarration(); scheduleAuto(); }

  /* ---------- 自动播放：有解说时等读完再进下一步 ---------- */
  var autoOn = false, autoTimer = 0;
  function stopPlay() {
    autoOn = false; clearTimeout(autoTimer); autoTimer = 0;
    $('#playLab').textContent = '自动播放';
    var use = $('#playBtn') && $('#playBtn').querySelector('use'); if (use) use.setAttribute('href', '#i-play');
  }
  function scheduleAuto() {
    clearTimeout(autoTimer); autoTimer = 0;
    if (!autoOn) return;
    if (narSound() && nar.playing) return;
    if (cur >= STEPS.length - 1) { stopPlay(); return; }
    autoTimer = setTimeout(function () {
      autoTimer = 0;
      if (!autoOn) return;
      if (cur >= STEPS.length - 1) { stopPlay(); return; }
      go(cur + 1);
    }, reduceMotion() ? 2200 : (narSound() ? 1600 : 7500));
  }

  /* ---------- 路由 ---------- */
  function go(i, dir) {
    if (i < 0 || i >= STEPS.length) return;
    if (!dir) dir = i >= cur ? 'fwd' : 'back';
    cur = i;
    applyStep(STEPS[i], dir);
    syncHashFromState();
    playNarration();
    scheduleAuto();
  }
  function syncHashFromState() {
    var id = curStep().id;
    if ((location.hash || '') !== '#/' + id) history.replaceState(null, '', '#/' + id);
    updateStepper();
    paintPanel();
    layout();
    wxMount();
  }
  function applyHash() {
    var raw = (location.hash || '').replace(/^#\/?/, ''), i = indexOfStep(raw);
    go(i >= 0 ? i : 0, 'fwd');
  }

  /* ==========================================================
     画面里的动作
     ========================================================== */
  var ACT = {
    shoot: function () { state.shoot = true; refresh(); toast('已拍 1 张，已存到手机'); },
    recognize: function () { wait('正在识别采购单…', reduceMotion() ? 300 : 1300, function () { go(cur + 1); }); },
    fix: function (t) {
      var k = t.getAttribute('data-fix');
      if (k === 'qty') state.fixQty = true; else if (k === 'qty70') { state.fixQty = true; toast('已保留 70，入库时请库房重点核对'); } else state.fixPrice = true;
      refresh(); if (flagsLeft() === 0) toast('都确认了');
    },
    'review-next': function () { if (flagsLeft()) { toast('还有 ' + flagsLeft() + ' 处待确认'); return; } go(cur + 1); },
    snap: function (t) {
      var k = t.getAttribute('data-s') + '-' + t.getAttribute('data-i');
      if (state.photoSet[k]) { toast('已经拍过了'); return; }
      state.photoSet[k] = 1; state.photos += 1; refresh();
    },
    submit: function () { wait('正在提交…', reduceMotion() ? 300 : 900, function () { state.submitted = true; refresh(); toast('已流转到库房'); }); },
    recv: function (t) {
      var k = t.getAttribute('data-key'), d = +t.getAttribute('data-d');
      state.recv[k] = Math.max(0, state.recv[k] + d);
      var row = t.closest('.d-step'), exp = +row.querySelector('span').textContent.replace(/\D/g, ''), got = state.recv[k], st = row.querySelector('.d-step-st');
      row.querySelector('.d-step-n').textContent = got;
      var kind = got === exp ? 'ok' : (got < exp ? 'short' : 'over');
      st.className = 'd-step-st ' + kind;
      st.innerHTML = kind === 'ok' ? svg('check', 'sm') : (kind === 'short' ? '少 ' + (exp - got) : '多 ' + (got - exp));
      paintProgress('rkN', 'rkBar', recvTotal(), 183);
      $('#ftRecv').textContent = recvTotal(); $('#ftIn').textContent = recvTotal() - 1;
    },
    inbound: function () { wait('正在入库…', reduceMotion() ? 300 : 900, function () { go(cur + 1); }); },
    pick: function (t) { state.priceSel = +t.getAttribute('data-s'); refresh(); },
    'price-row': function (t) { var i = +t.getAttribute('data-s'); state.prices[i] = ST[i].price; state.priceSel = i; refresh(); if (state.prices.every(function (p) { return p != null; })) toast('5 款都定好了'); },
    'price-apply': function () { state.prices = ST.map(function (s) { return s.price; }); refresh(); toast('已采用 5 款的建议价'); },
    'price-remind': function () { toast('还有 ' + state.prices.filter(function (p) { return p == null; }).length + ' 款没定价'); },
    'label-pick': function (t) {
      var code = t.getAttribute('data-code'), all = [];
      ST.forEach(function (s) { s.colors.forEach(function (c) { (c.run.F ? ['F'] : SIZES).forEach(function (z) { if (c.run[z] != null) all.push(skuCode(s, c, z)); }); }); });
      state.labelIdx = Math.max(0, all.indexOf(code)); refresh();
    },
    print: function () {
      if (state.printing || state.printN >= 182) return;
      state.printing = true; var tk = genToken, n = 0; refresh();
      var iv = setInterval(function () {
        if (tk !== genToken || curStep().id !== 'hq-label') { clearInterval(iv); return; }
        n = Math.min(182, n + (SHOT ? 182 : 26)); state.printN = n;
        if (n >= 182) { state.printing = false; clearInterval(iv); refresh(); toast('已发送到库房的标签机'); return; }
        if (state.printing) refresh();
      }, SHOT ? 10 : 260);
    },
    pack: function () { if (state.shipped) return; state.packed = Math.min(TR.rows.length, state.packed + 1); refresh(); if (state.packed === TR.rows.length) toast('40 件都核对过了'); },
    'pack-all': function () { if (state.shipped) return; state.packed = TR.rows.length; refresh(); toast('40 件都核对过了'); },
    ship: function () { if (state.packed < TR.rows.length) { toast('还有 ' + (TR.rows.length - state.packed) + ' 行没扫码核对'); return; } wait('正在发货…', reduceMotion() ? 300 : 800, function () { state.shipped = true; refresh(); }); },
    receive: function () { wait('正在确认收货…', reduceMotion() ? 300 : 800, function () { state.received = true; refresh(); toast('库存已落到滨江店'); }); },
    'go-scan': function () { go(indexOfStep('sale-scan')); },
    scan: function () { if (state.cart >= 3) { toast('这三件先结账'); return; } state.cart += 1; refresh(); },
    pay: function () { if (state.pay !== 'idle') return; state.pay = 'busy'; refresh(); after(reduceMotion() ? 300 : 1100, function () { state.pay = 'ok'; refresh(); }); },
    'add-wecom': function () { state.added = true; refresh(); toast('已发送邀请，苏晴通过后就是好友了'); },
    deliver: function () { wait('正在确认交付…', reduceMotion() ? 300 : 800, function () { state.delivered = true; refresh(); }); },
    trace: function (t) { state.trace = +t.getAttribute('data-i'); refresh(); },
    'pick-color': function (t) { state.color = +t.getAttribute('data-i'); refresh(); },
    'pick-size': function (t) { state.size = +t.getAttribute('data-i'); refresh(); },
    restart: function () { go(0); },
    back: function () { go(cur - 1, 'back'); },
    tab: function (t) { var k = t.getAttribute('data-tab'); if (k === 'scan') go(indexOfStep('sale-scan')); else toast('演示里只走主线'); },
    'nar-toggle': function () { setNarration(!nar.on); },
    'nar-replay': function () { unlockNar(); nar.key = ''; playNarration(true); },
    toast: function (t) { toast(t.getAttribute('data-toast') || '演示'); }
  };

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-wx]');
    if (t) { wxAction(t); return; }
    t = e.target.closest('[data-view-btn]');
    if (t) { setView(t.getAttribute('data-view-btn')); return; }
    t = e.target.closest('[data-ov]');
    if (t) { setView('story'); var si = indexOfStep(t.getAttribute('data-ov')); if (si >= 0) go(si); return; }
    t = e.target.closest('[data-jump]');
    if (t) { var gi = +t.getAttribute('data-jump'); for (var i = 0; i < STEPS.length; i++) if (STEPS[i].g === gi) { go(i); break; } return; }
    t = e.target.closest('[data-nar-rate]');
    if (t) {
      nar.rate = +t.getAttribute('data-nar-rate');
      if (nar.audio) nar.audio.playbackRate = nar.rate;
      $$('[data-nar-rate]').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.getAttribute('data-nar-rate') === nar.rate)); });
      if (nar.playing) { var k = nar.key; nar.key = ''; playNarration(true); }
      updateNarrationUI();
      return;
    }
    t = e.target.closest('[data-act]');
    if (t) { var fn = ACT[t.getAttribute('data-act')]; if (fn) fn(t); return; }
    t = e.target.closest('[data-next]');
    if (t) { go(cur + 1); return; }
    t = e.target.closest('[data-toast]');
    if (t) { toast(t.getAttribute('data-toast')); return; }
  });
  $('#prevBtn').addEventListener('click', function () { go(cur - 1, 'back'); });
  $('#nextBtn').addEventListener('click', function () { go(cur + 1, 'fwd'); });
  $('#playBtn').addEventListener('click', function () {
    if (autoOn) { stopPlay(); return; }
    autoOn = true; $('#playLab').textContent = '暂停';
    $('#playBtn').querySelector('use').setAttribute('href', '#i-pause');
    scheduleAuto();
  });
  groups.addEventListener('click', function (e) { var d = e.target.closest('.dot'); if (d) go(+d.dataset.i); });
  window.addEventListener('resize', layout);
  wxBody.addEventListener('scroll', function (e) { if (e.target && e.target.id === 'cxScroll') state.wxScroll = e.target.scrollTop; }, true);
  window.addEventListener('hashchange', applyHash);
  /* 浏览器要用户操作一次才让出声：第一次点击后自动开始读当前这一屏 */
  document.addEventListener('click', unlockNar, true);
  document.addEventListener('keydown', unlockNar, true);
  window.addEventListener('keydown', function (e) {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(cur + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(cur - 1, 'back'); }
  });

  /* 截图模式（总览缩略图用）：?shot=phone 只出 390×844 的手机画面；?shot=win 只出电脑窗口 */
  if (params.get('shot') === 'phone') document.body.classList.add('shot-phone');
  else if (params.get('shot') === 'win') document.body.classList.add('shot-win');
  tickClock();
  buildStepper();
  buildOverview();
  layout();
  overview.hidden = true;
  applyHash();
})();
