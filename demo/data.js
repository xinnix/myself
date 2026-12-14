/* 如故 · 服装连锁全流程演示 —— 数据与文案
   所有人名、门店、款号、数字都是演示数据，彼此自洽。
   故事线：一件双面呢大衣，从 12/15 采购入库，到 12/18 在滨江店卖出，再到 12/21 回访。
   金额单位：元（页面上直接显示为整数元）。 */
window.DEMO = (function () {
  'use strict';

  /* 品牌与口径：改品牌名只改这里。mark 是吊牌上的字标，name 是顾客看到的小程序名；如故是系统名，不出现在顾客眼前 */
  var BRAND = { mark: 'MYSELF', name: 'Myself 服饰', line: '服装连锁 · 全流程演示', mall: 'Myself 服饰', corp: 'Myself 服饰' };

  var PEOPLE = {
    buyer:    { name: '林哲',   role: '采购员',   org: '总部 · 采购部', ini: '林', bg: '#FBE9E2', fg: '#A0452F' },
    keeper:   { name: '周建国', role: '库管',     org: '总仓',         ini: '周', bg: '#F4EBDA', fg: '#7A5A1E', call: '周师傅' },
    hq:       { name: '何蕾',   role: '总部运营', org: '总部',         ini: '何', bg: '#E6ECF4', fg: '#3D5A80' },
    manager:  { name: '郑楠',   role: '店长',     org: '滨江店',       ini: '郑', bg: '#E3ECE6', fg: '#31594D' },
    clerk:    { name: '苏晴',   role: '搭配顾问', org: '滨江店',       ini: '苏', bg: '#F6E4EC', fg: '#A03E66' },
    customer: { name: '周妍',   role: '会员',     org: '滨江店',       ini: '妍', bg: '#FFF1DE', fg: '#A8681A' }
  };

  var SIZES = ['S', 'M', 'L', 'XL'];

  /* 面料色：平面图的填色、暗部、描边 */
  var CLOTH = {
    oat:    { fill: '#E8DCC8', dark: '#D6C6AB', ink: '#8C7B62' },
    black:  { fill: '#34333A', dark: '#26252B', ink: '#8E8C96' },
    grey:   { fill: '#C9CBD0', dark: '#B3B6BD', ink: '#6E727A' },
    brown:  { fill: '#7A5A44', dark: '#63482F', ink: '#C9B09A' },
    ivory:  { fill: '#F3EDE2', dark: '#E2D8C8', ink: '#A79B88' },
    blue:   { fill: '#8FA8C4', dark: '#7893B2', ink: '#42597A' },
    camel:  { fill: '#C9A878', dark: '#B3905F', ink: '#7A5D33' },
    silver: { fill: '#B9B7B4', dark: '#A3A19E', ink: '#66645F' }
  };

  /* 款（Product）与色码（SKU 的颜色 + 配码）。cost / price 单位：元 */
  var STYLES = [
    { id: 'W2412-01', type: 'coat',    name: '双面呢大衣', material: '羊毛 90% · 尼龙 10%', cost: 420, price: 1398,
      colors: [
        { name: '燕麦米', code: 'OAT', cloth: 'oat',   run: { S: 4, M: 8, L: 6, XL: 2 } },
        { name: '黑',     code: 'BLK', cloth: 'black', run: { S: 3, M: 6, L: 5, XL: 2 } }
      ] },
    { id: 'W2412-02', type: 'knit',    name: '高领羊绒衫', material: '羊绒 100%', cost: 180, price: 598,
      colors: [
        { name: '燕麦米', code: 'OAT', cloth: 'oat',   run: { S: 4, M: 8, L: 5 } },
        { name: '雾灰',   code: 'GRY', cloth: 'grey',  run: { S: 3, M: 6, L: 4 } },
        { name: '黑',     code: 'BLK', cloth: 'black', run: { S: 3, M: 7, L: 5 } }
      ] },
    { id: 'W2412-03', type: 'trouser', name: '直筒西裤', material: '羊毛聚酯混纺', cost: 95, price: 318,
      colors: [
        { name: '黑', code: 'BLK', cloth: 'black', run: { S: 4, M: 9, L: 6, XL: 3 } },
        { name: '咖', code: 'BRN', cloth: 'brown', run: { S: 2, M: 5, L: 4, XL: 1 } }
      ] },
    { id: 'W2412-04', type: 'shirt',   name: '法兰绒衬衫', material: '纯棉 法兰绒', cost: 68, price: 228,
      colors: [
        { name: '米白', code: 'IVR', cloth: 'ivory', run: { S: 5, M: 9, L: 6 } },
        { name: '蓝',   code: 'BLU', cloth: 'blue',  run: { S: 4, M: 7, L: 5 } }
      ] },
    { id: 'W2412-05', type: 'scarf',   name: '羊毛围巾', material: '羊毛 100%', cost: 45, price: 148,
      colors: [
        { name: '驼', code: 'CML', cloth: 'camel',  run: { F: 20 } },
        { name: '灰', code: 'SLV', cloth: 'silver', run: { F: 12 } }
      ] }
  ];
  function runSum(run) { var n = 0; for (var k in run) n += run[k]; return n; }
  function styleQty(s) { return s.colors.reduce(function (n, c) { return n + runSum(c.run); }, 0); }
  function skuCode(s, c, size) { return s.id + '-' + c.code + '-' + (size || 'F'); }

  /* 采购单：识别出的原始结果（含两处要人确认的标记） */
  var PO = {
    no: 'PO-20261215-01', supplier: '旺角服饰', market: '四季青 · 常青档口', contact: '王老板',
    submittedAt: '12/15 14:20', pieces: 183, amount: 30338, styles: 5, colors: 11,
    flags: {
      qty:    { style: 1, color: 2, size: 'M', wrong: 70, right: 7, note: '数量 70 明显偏大，疑似多识别了一个 0' },
      price:  { style: 3, note: '单据上这一行没有单价', suggest: 68 }
    }
  };

  /* 验货：实收、瑕疵（瑕疵不入库） */
  var INBOUND = {
    received: 182, defective: 1,
    defect: { style: 0, color: 1, size: 'L', n: 1, why: '扣子松动', action: '退回供应商' },
    ledger: [
      { style: 0, color: 0, n: 20 }, { style: 0, color: 1, n: 15 },
      { style: 1, color: 0, n: 17 }, { style: 1, color: 1, n: 13 }, { style: 1, color: 2, n: 15 },
      { style: 2, color: 0, n: 22 }, { style: 2, color: 1, n: 12 },
      { style: 3, color: 0, n: 20 }, { style: 3, color: 1, n: 16 },
      { style: 4, color: 0, n: 20 }, { style: 4, color: 1, n: 12 }
    ]
  };

  /* 调拨：总仓 → 滨江店 */
  var TRANSFER = {
    no: 'TR-20261216-03', from: '总仓', to: '滨江店', by: 'manager', pieces: 40,
    rows: [
      { style: 0, color: 0, run: { S: 1, M: 3, L: 2, XL: 1 } },
      { style: 0, color: 1, run: { S: 1, M: 2, L: 2 } },
      { style: 1, color: 0, run: { S: 2, M: 4, L: 2 } },
      { style: 1, color: 1, run: { S: 1, M: 2, L: 2 } },
      { style: 2, color: 0, run: { S: 2, M: 4, L: 3, XL: 1 } },
      { style: 4, color: 0, run: { F: 5 } }
    ],
    sentAt: '12/16 09:30', arrivedAt: '12/16 14:10'
  };

  /* 门店销售：苏晴扫三件吊牌 */
  var ORDER = {
    no: 'SO-20261218-037', store: '滨江店', clerk: 'clerk', customer: 'customer', at: '12/18 15:36',
    items: [
      { style: 0, color: 0, size: 'M', qty: 1, price: 1398 },
      { style: 1, color: 0, size: 'M', qty: 1, price: 598 },
      { style: 4, color: 0, size: 'F', qty: 1, price: 148 }
    ],
    total: 2144, pieces: 3, points: 214,
    clerkDayBefore: 3860, clerkDayCount: 5
  };

  /* 老板看板 */
  var BOARD = {
    kpi: [
      { v: '¥28,640', l: '今日营收', d: '+12.4% 较上周同日', tone: 'up' },
      { v: '23', l: '今日订单', d: '+3 单', tone: 'up' },
      { v: '¥1,245', l: '客单价', d: '+¥86', tone: 'up' },
      { v: '31.6%', l: '90 天复购率', d: '+2.1 个百分点', tone: '' }
    ],
    days: [
      { d: '12/5', v: 18.2 }, { d: '12/6', v: 21.5 }, { d: '12/7', v: 19.8 }, { d: '12/8', v: 24.1 }, { d: '12/9', v: 22.6 },
      { d: '12/10', v: 31.4 }, { d: '12/11', v: 35.2 }, { d: '12/12', v: 17.9 }, { d: '12/13', v: 20.3 }, { d: '12/14', v: 22.8 },
      { d: '12/15', v: 21.1 }, { d: '12/16', v: 25.6 }, { d: '12/17', v: 23.4 }, { d: '12/18', v: 28.6 }
    ],
    stores: [
      { name: '滨江店', v: 9860, n: 8, pct: 100 }, { name: '西溪店', v: 7420, n: 6, pct: 75 },
      { name: '湖滨店', v: 5980, n: 5, pct: 61 }, { name: '城北店', v: 5380, n: 4, pct: 55 }
    ],
    staff: [
      { name: '苏晴', store: '滨江店', v: 6004, n: 6, ini: '苏', bg: '#F6E4EC', fg: '#A03E66' },
      { name: '郑楠', store: '滨江店', v: 3856, n: 4, ini: '郑', bg: '#E3ECE6', fg: '#31594D' },
      { name: '罗一帆', store: '西溪店', v: 3212, n: 4, ini: '罗', bg: '#E6ECF4', fg: '#3D5A80' },
      { name: '陈可', store: '湖滨店', v: 2980, n: 3, ini: '陈', bg: '#F4EBDA', fg: '#7A5A1E' },
      { name: '李萌', store: '城北店', v: 2756, n: 3, ini: '李', bg: '#FBE9E2', fg: '#A0452F' }
    ],
    funnel: [
      { l: '门店支付单', v: 1286, pct: 100 }, { l: '加了企微', v: 742, pct: 57.7 },
      { l: '有顾客记忆', v: 610, pct: 47.4 }, { l: '被回访过', v: 488, pct: 37.9 },
      { l: '回头复购', v: 406, pct: 31.6 }
    ],
    stock: [
      { l: '总仓', v: '4,216 件', d: '货值 ¥386 万' }, { l: '在途', v: '12 件', d: '1 张发货单 · 发城北店' },
      { l: '门店合计', v: '6,880 件', d: '4 家门店' }
    ],
    alerts: [
      { tone: 'warn', t: 'W2411-07 羊毛开衫 售罄率 12%', s: '上架 28 天，建议提早清货' },
      { tone: 'ok', t: 'W2412-01 双面呢大衣 售罄率 19%', s: '上架 3 天，卖得快，留意补货' }
    ]
  };

  /* 一件大衣的旅程（商品追溯） */
  var TRACE = [
    { at: '12/15 14:05', who: '采购员 林哲', what: '拍采购单、识别校对、拍实物照片', ref: PO.no, icon: 'camera', tone: 0 },
    { at: '12/15 16:40', who: '库管 周建国', what: '验货验数，燕麦米 M 码入库 8 件', ref: '总仓 +8', icon: 'box', tone: 1 },
    { at: '12/15 17:10', who: '总部运营 何蕾', what: '定价 ¥1,398，打价签，上架', ref: '线上线下同时可售', icon: 'tag', tone: 2 },
    { at: '12/16 09:30', who: '库管 周建国', what: '按发货单拣货，M 码 3 件发往滨江店', ref: TRANSFER.no, icon: 'truck', tone: 3 },
    { at: '12/16 14:10', who: '店长 郑楠', what: '门店扫码收货，3 件落到滨江店库存', ref: '滨江店 +3', icon: 'store', tone: 3 },
    { at: '12/18 15:36', who: '搭配顾问 苏晴', what: '扫吊牌开单，业绩记在苏晴名下', ref: ORDER.no, icon: 'scan', tone: 4 },
    { at: '12/18 15:37', who: '会员 周妍', what: '微信扫码支付，加了苏晴的企微', ref: '¥1,398 · 已加企微', icon: 'wecom', tone: 5 },
    { at: '12/21', who: '搭配顾问 苏晴', what: '穿着回访，推荐了试过的直筒西裤', ref: '副驾起草 · 本人发送', icon: 'message', tone: 5 }
  ];

  /* ---------- 企微副驾（演示数据；副驾面板按如故真实版式重画） ---------- */
  var WX = {
    brand: 'remo',
    staff: {
      clerk: { name: '苏晴', title: '搭配顾问 · 滨江店', org: BRAND.name, ini: '苏', bg: '#F6E4EC', fg: '#A03E66' }
    },
    list: [
      { name: '周妍', ini: '妍', bg: '#FFF1DE', fg: '#A8681A', preview: '好的谢谢，回去试试', time: '周五' },
      { name: '李萌', ini: '萌', bg: '#E6F4F1', fg: '#0E7C6B', preview: '好的，周末去看看', time: '昨天' },
      { name: '陈姐', ini: '陈', bg: '#EDE9FE', fg: '#6D28D9', preview: '裤子我周六来取', time: '周二' },
      { name: '滨江店 · 同事群', ini: '店', bg: '#E5E7EB', fg: '#4B5563', preview: '店长：周五盘点，下班后留半小时', time: '周一' }
    ],
    contact: { name: '周妍', ini: '妍', bg: '#FFF1DE', fg: '#A8681A' },
    chat: {
      base: [ { t: '周五 15:42' }, { c: '好的谢谢，回去试试' }, { me: '穿着有不合适随时找我' } ],
      later: null
    },
    panel: {
      stats: '已起草 5 条 · 协助成交 2 次',
      others: { n: 3, esc: 0 },
      tasks: {
        open:      { kind: '穿着回访', who: '周妍', title: '3 天前买了双面呢大衣，今天该回访了', meta: '1 小时前', acts: [ { label: '去回访', act: 'next' }, { label: '看推荐', act: 'rec' } ] },
        restock:   { kind: '到货通知', who: '周妍', title: '试穿的直筒西裤 M 码今天到店了', meta: '刚刚' }
      },
      profile: {
        updated: '刚刚', intent: 'HIGH', intentLabel: '高意向',
        trip: ['周五到店 ¥2,144', '累计 3 单 ¥2,520'],
        summary: '常穿 M 码，通勤风，偏爱燕麦、黑这类基础色；不穿化纤。周五在滨江店买了双面呢大衣、高领衫和围巾，由苏晴接待。试过直筒西裤，M 码当时缺货。',
        taboos: ['m1']
      },
      memories: [
        { id: 'm1', type: '禁忌', subject: '不穿化纤', content: '只穿天然面料，羊毛、羊绒、纯棉都可以；化纤的一律不推。', status: 'ACTIVE', locked: true, source: '人工录入', excerpt: '', note: '去年 11 月到店试衣时由苏晴录入并锁定', first: '11 个月前', updated: '3 个月前', conf: 100 },
        { id: 'm2', type: '偏好', subject: '基础色', content: '偏爱燕麦米、黑、驼这类基础色，亮色基本不买。', status: 'ACTIVE', locked: false, source: 'AI 提取', excerpt: '亮色的我穿不出去', first: '10 个月前', updated: '周五', conf: 88 },
        { id: 'm3', type: '偏好', subject: '尺码', content: '上装 M，下装 M；裤长偏长，买裤子通常要改边。', status: 'ACTIVE', locked: true, source: '人工录入', excerpt: '', note: '试衣时苏晴录入并锁定', first: '11 个月前', updated: '周五', conf: 100 },
        { id: 'm4', type: '场景', subject: '通勤', content: '周一到周五通勤，周末带娃；要能机洗、好打理的款。', status: 'ACTIVE', locked: false, source: 'AI 提取', excerpt: '平时上班带娃，没时间手洗', first: '2 个月前', updated: '3 周前', conf: 84 }
      ],
      fresh: null,
      counts: { sessions: 3, orders: 3, memories: 4 },
      insight: {
        intent: '售后关怀',
        meters: [ { label: '焦虑', v: 0.18, word: '平稳', hot: false }, { label: '价敏', v: 0.26, word: '一般', hot: false }, { label: '信任', v: 0.9, word: '稳固', hot: false } ],
        brief: '老客回访，关心的是穿着体验，不是价格。先问合不合适，再提她试过、没她码的直筒西裤。',
        refs: ['记忆', '订单', '待办']
      },
      paste: '待办：周妍 3 天前买了双面呢大衣，今天做一次穿着回访。',
      scripts: [
        '周姐，大衣穿了几天啦？双面呢刚开始会有点硬，穿两天就顺了。您那天试的直筒西裤，M 码这两天到店了，我给您留一条？配这件大衣正好。',
        '周姐，前几天那件大衣还合身吗？袖长要是不合适，店里可以帮您改。对了，您要的西裤 M 码到了，给您留着。'
      ],
      recs: [
        { kind: '商品', name: '直筒西裤 黑 M', right: '¥318', why: '试穿 L 偏大 · 登记了 M 码到货提醒', act: '发卡', card: '直筒西裤 · 黑', sub: '¥318 · 滨江店有货', gm: ['trouser', 'black'] },
        { kind: '商品', name: '高领羊绒衫 雾灰 M', right: '¥598', why: '买过燕麦米 · 偏好基础色', act: '发卡', card: '高领羊绒衫 · 雾灰', sub: '¥598 · 滨江店有货', gm: ['knit', 'grey'] },
        { kind: '券', name: '免费改裤脚 1 次', right: '已领未用', why: '记忆：裤长偏长，需要改边', act: '发券', card: '免费改裤脚 · 1 次', sub: '滨江店 · 到店可用' }
      ]
    }
  };

  var GROUPS = [
    { name: '采购',     color: '#C2553A' },
    { name: '库房',     color: '#9A7433' },
    { name: '总部',     color: '#52688A' },
    { name: '调拨',     color: '#3C8C77' },
    { name: '门店销售', color: '#B04D78' },
    { name: '企微私域', color: '#7B5BB8' },
    { name: '老板看板', color: '#8A8A94' }
  ];

  /* 步骤表：frame 是 phone（手机）、pc（管理后台窗口）或 wx（企微窗口）；who 是手机画面里的身份 */
  var STEPS = [
    { id: 'buy-today', g: 0, cap: '今天 · 采购员', frame: 'phone', who: 'buyer', page: 'buy-today',
      title: '采购员打开，先看今天要补什么',
      lead: '这是改造后的如故：一家服装连锁店，从采购到复购都在同一个系统里。先从采购员林哲看起。昨天提交的十二款已入库十一款，双面呢大衣黑 L 还欠六件；今天下午去四季青，把冬季最后一批补齐。',
      behind: ['员工端是一个小程序，采购员、库房、店员共用，按角色显示不同的工作台；身份用企微登录，不用另记账号。', '采购、库房、总部、调拨、门店销售这几组是规划中的原型界面，数据都是演示数据。'],
      tags: ['采购员', '今天'] },

    { id: 'buy-shoot', g: 0, cap: '拍采购单', frame: 'phone', who: 'buyer', page: 'buy-shoot',
      title: '在市场拍一张采购单',
      lead: '林哲在档口拍下配码单。点快门，照片存进草稿。市场里信号常常不好，草稿先存在手机上，有网再传。',
      behind: ['点画面里的快门试一下。', '采购单可能是手写的，也可能是档口打印的配码单或微信截图，识别针对这几种常见版式。'],
      tags: ['采购', '拍照'] },

    { id: 'buy-review', g: 0, cap: '识别与校对', frame: 'phone', who: 'buyer', page: 'buy-review',
      title: '识别出 5 个款，2 处要人确认',
      lead: '系统把款号、品名、颜色、配码、单价读成一张表。拿不准的地方用规则标出来：一处数量大得离谱，一处缺单价。林哲点一下改掉，才往下走。',
      behind: ['AI 只产草稿，人校对才落库。', '识别结果是预写的；可疑项靠规则标，不靠模型自己报的把握度。'],
      tags: ['采购', 'AI 识别'] },

    { id: 'buy-photos', g: 0, cap: '拍实物照片', frame: 'phone', who: 'buyer', page: 'buy-photos',
      title: '每个款拍三张照片',
      lead: '每个款拍正面、背面、细节各一张。这些照片就是之后商城里的商品图，不用回公司再拍一遍。',
      behind: ['点空着的格子可以补拍。', '第一版的商品图质量靠采购规范：平铺或挂拍，背景干净。'],
      tags: ['采购', '实物照片'] },

    { id: 'buy-submit', g: 0, cap: '提交，流转到库房', frame: 'phone', who: 'buyer', page: 'buy-submit',
      title: '提交后，单子自己走到库房',
      lead: '五款、十一个配色、一百八十三件，采购额三万零三百三十八元。点提交，采购单流转到库房；款和色码的档案也同时建好了。',
      behind: ['提交时就生成「款 + 色码」的档案，后面的入库、定价、上架都挂在这份档案上，不用重复录入。'],
      tags: ['采购', '流转'] },

    { id: 'wh-inbox', g: 1, cap: '今天 · 库管', frame: 'phone', who: 'keeper', page: 'wh-inbox',
      title: '库房收到一张待验的采购单',
      lead: '换成库房的周师傅。下午到的这单排在最前面：五款、一百八十三件。昨天那单的大衣黑 L 还欠六件，也挂着。',
      behind: ['同一个员工端，库房看到的是收货和库存。', '原型界面，演示数据。'],
      tags: ['库房', '待收货'] },

    { id: 'wh-check', g: 1, cap: '验货验数', frame: 'phone', who: 'keeper', page: 'wh-check',
      title: '按色码点数，瑕疵当场记',
      lead: '按款和颜色分组，每个尺码一行，默认等于应到数。少了一件、扣子松了，当场记下。扫吊牌上的码，可以直接跳到那一行。',
      behind: ['点加减号试一试，合计会跟着变。', '支持分批到货，欠数一直挂到关单。'],
      tags: ['库房', '验货'] },

    { id: 'wh-done', g: 1, cap: '入库', frame: 'phone', who: 'keeper', page: 'wh-done',
      title: '入库完成，每一件都有来处',
      lead: '实收一百八十二件，瑕疵一件退回。每入一笔，库存流水就多一行：哪个款、哪个码、多少件、来自哪张采购单、谁验的货。',
      behind: ['库存只追加流水、不改历史，盘点差异能追到人。', '入库后自动通知总部定价。'],
      tags: ['库房', '库存流水'] },

    { id: 'hq-price', g: 2, cap: '总部 · 定价', frame: 'pc', page: 'hq-price',
      title: '总部在后台定价',
      lead: '入库以后，总部运营何蕾在后台看到这五款。成本来自采购单，系统按倍率给出建议零售价。一键采用，或者逐款改。',
      behind: ['这是管理后台，在电脑上用。', '点「一键采用建议价」试一下。', '原型界面，演示数据。'],
      tags: ['总部', '定价'] },

    { id: 'hq-label', g: 2, cap: '打价签', frame: 'pc', page: 'hq-label',
      title: '一张价签，扫码用三处',
      lead: '价签就是挂在衣服上的吊牌。上面印款名、颜色尺码、价格，还有条码和二维码。条码给扫码枪用，二维码给手机用。同一张码：店员扫是开单记业绩，库房扫是验货拣货，顾客扫是看商品和搭配。',
      behind: ['点不同的色码，可以预览对应的价签。', '一个色码一个版，每件打一张：33 个色码、182 张。', '二维码里是一条我们自己的链接，以后换打开方式不用重印。', '打印机选型、「扫普通链接打开小程序」的平台规则，上线前要先验证。'],
      tags: ['总部', '价签'] },

    { id: 'hq-listed', g: 2, cap: '上架', frame: 'phone', who: 'customer', page: 'hq-listed',
      title: '上架：线上线下同时开卖',
      lead: '价签打好，点一下上架，款就变成可售。顾客小程序里马上能选颜色、选尺码；门店里的衣服，也挂上了带码的吊牌。',
      behind: ['这是顾客看到的小程序商城，如故已有，只需加色码选择。', '显示的门店库存是演示数据。'],
      tags: ['上架', '顾客小程序'] },

    { id: 'tr-pack', g: 3, cap: '库房发货', frame: 'phone', who: 'keeper', page: 'tr-pack',
      title: '发货单：扫一件勾一件',
      lead: '滨江店要货四十件。库房按发货单拣货，扫一件吊牌勾一件，四十件齐了才能发。发货后总仓减四十，这批货算在途。',
      behind: ['门店确认收货之前，货不算门店的。'],
      tags: ['调拨', '发货单'] },

    { id: 'tr-receive', g: 3, cap: '门店收货', frame: 'phone', who: 'manager', page: 'tr-receive',
      title: '门店扫码收货，库存落到门店',
      lead: '第二天到店，店长郑楠扫码核对。实收四十件，差异为零，点确认，这四十件才落到滨江店的库存里。',
      behind: ['少件、破损可以当场记差异，挂给总部处理。'],
      tags: ['调拨', '收货确认'] },

    { id: 'sale-today', g: 4, cap: '今天 · 店员', frame: 'phone', who: 'clerk', page: 'sale-today',
      title: '店员苏晴的一天从扫码开始',
      lead: '前天到的大衣和羊绒衫已经上货架。老顾客周妍上周说这周来看大衣，她的 M 码到了三件。苏晴点「扫码开单」，不用收银机。',
      behind: ['店员用的是同一个员工端。', '加企微、回访这些事，也在这一端提醒。'],
      tags: ['门店', '店员'] },

    { id: 'sale-scan', g: 4, cap: '扫吊牌开单', frame: 'phone', who: 'clerk', page: 'sale-scan',
      title: '扫吊牌，衣服进购物车',
      lead: '顾客挑好了，苏晴逐件扫吊牌。每扫一件，款、色、码、价格自动带出来，业绩同时记在她名下。三件，两千一百四十四元。',
      behind: ['点取景框可以再扫一件。', '价格以系统为准，店员改不了；打折和改价是另一个流程。'],
      tags: ['门店', '扫码开单'] },

    { id: 'sale-qr', g: 4, cap: '请顾客扫码', frame: 'phone', who: 'clerk', page: 'sale-qr',
      title: '手机上出订单码，请顾客扫',
      lead: '苏晴的手机上出现订单码。顾客用微信扫一下，在自己手机上付款。整套不需要收银机、扫码枪，也不需要电脑。',
      behind: ['现在只演微信支付。现金、支付宝要走「线下收款登记」，接入前要先和商家定。'],
      tags: ['门店', '订单码'] },

    { id: 'cust-pay', g: 4, cap: '顾客 · 扫码支付', frame: 'phone', who: 'customer', page: 'cust-pay',
      title: '顾客扫码，确认订单，付款',
      lead: '这是顾客手机上的画面：滨江店、三件衣服、两千一百四十四元，店员苏晴为您服务。点微信支付。',
      behind: ['如故已有的小程序支付能力。', '演示里的支付是模拟的，不调真实接口。'],
      tags: ['顾客', '支付'] },

    { id: 'cust-add', g: 4, cap: '支付成功 · 专属顾问', frame: 'phone', who: 'customer', page: 'cust-add',
      title: '付完款，顺势加个企微',
      lead: '支付成功页上写着：您的专属顾问苏晴，就是刚才服务您的店员。点一下加企业微信。以后她要的码到了、新款到店了，苏晴会在微信里告诉她。',
      behind: ['加不加由顾客自己决定，不加不影响任何服务。', '连接发生在支付那一刻：顾客用微信付款，身份就已经在系统里了。这是线下店零成本的入口。', '加企微、「联系我」是如故已有的能力。'],
      tags: ['顾客', '加企微'] },

    { id: 'sale-done', g: 4, cap: '确认交付', frame: 'phone', who: 'clerk', page: 'sale-done',
      title: '确认交付：业绩、库存同时记好',
      lead: '苏晴这边看到「已支付」，点确认交付，顾客就可以把衣服带走了。业绩加两千一百四十四元，滨江店库存减三件，订单完成。',
      behind: ['库存是开单时就占住的；顾客没付、订单关掉，会自动放回。'],
      tags: ['门店', '业绩'] },

    { id: 'wx-open', g: 5, cap: '企微 · 打开副驾', frame: 'wx', page: 'wx', wx: 'open',
      title: '顾客加了企微，店员多了一个副驾',
      lead: '顾客走后，苏晴在企微里回消息。聊天窗口旁边有个副驾，一打开就认出这位是周妍：常穿什么码、偏爱什么色、有什么不穿的、三天前买了什么，都在眼前。',
      behind: ['企微侧边栏（如故副驾）是已上线的真实页面，按真实版式重画；企微窗口和聊天内容是预写的演示。', '卖的人就是顾问：业绩归属、客户归属、顾问关系，都来自「谁扫码开单」，不用另外分配。'],
      tags: ['企微', '顾客画像'] },

    { id: 'wx-followup', g: 5, cap: '回访 · AI 起草', frame: 'wx', page: 'wx', wx: 'reply',
      title: '三天后，副驾提醒该回访了',
      lead: '交付满三天，副驾给苏晴排了一条回访任务。点「洞察」，它先给判断：老客回访，关心的是穿着体验，不是价格；再给一段话术，用上了她记下的偏好。苏晴觉得行，自己点发送。',
      behind: ['真实的产品就是这样：AI 只起草，每一条都由本人在企微里确认后才发出，系统不会自动发。', '「交付满三天回访」这条任务规则要新加：如故现在的任务规则里有发货、取消、退款、注册，还没有「交付」。', '话术里提到的西裤，是她试过、当时没码的那一条。'],
      tags: ['企微', 'AI 起草'] },

    { id: 'wx-restock', g: 5, cap: '到货提醒', frame: 'wx', page: 'wx', wx: 'recommend',
      title: '她要的码到了，副驾已经排好',
      lead: '周妍试过的直筒西裤，M 码到店了。副驾把它排在推荐的第一位，写着理由。点「发卡」，商品卡片进了聊天，顾客点开就是商城。',
      behind: ['推荐按规则挑：登记过的缺货、买过的品类、记下的偏好。', '价格和推荐理由是演示数据。'],
      tags: ['企微', '到货提醒'] },

    { id: 'boss-trace', g: 6, cap: '一件大衣的旅程', frame: 'pc', page: 'boss-trace',
      title: '一件大衣，从采购单到顾客衣橱',
      lead: '吊牌上的码从头用到尾，所以总部能回答一个问题：这件大衣怎么来的、哪天入库、调到哪家店、谁卖的、卖给了谁、有没有加上企微。',
      behind: ['点时间线上的任一节点，会亮出它对应的单据号。', '码是「款、色、码」一级的，不是每件一个序列号：追得到这个色码去了哪家店、卖了几件，追不到单件。要追到单件，得每件一个唯一码，成本更高，按需再加。', '原型界面，演示数据。'],
      tags: ['看板', '商品追溯'] },

    { id: 'boss-board', g: 6, cap: '经营看板', frame: 'pc', page: 'boss-board',
      title: '老板看的：今天的生意，和明天的客人',
      lead: '今天的营收、客单价、门店和店员的排行；再往下是私域这条线：多少支付单加了企微、多少人被回访过、多少人回来复购。',
      behind: ['如故已有经营看板，这里加了门店、店员业绩，和「支付到加微到复购」的漏斗。', '数字都是演示数据。'],
      tags: ['看板', '经营'] }
  ];

  return {
    BRAND: BRAND, PEOPLE: PEOPLE, SIZES: SIZES, CLOTH: CLOTH,
    STYLES: STYLES, PO: PO, INBOUND: INBOUND, TRANSFER: TRANSFER, ORDER: ORDER,
    BOARD: BOARD, TRACE: TRACE, WX: WX, GROUPS: GROUPS, STEPS: STEPS,
    runSum: runSum, styleQty: styleQty, skuCode: skuCode
  };
})();
