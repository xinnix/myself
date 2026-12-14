// 照着主讲人的操作，从第一屏点到最后一屏，每一步核对状态。由 check.mjs walkthrough 放进页面里执行，返回一份报告。
// 异步状态（识别、支付、副驾起草……）一律轮询到它出现为止，不用固定等待，机器再忙也不会误报。
// 改了 data.js 里的文案或 app.js 里的按钮之后，这里的文字和选择器可能要跟着改。
(async function () {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
  const out = [];
  const log = (name, ok, extra) => out.push((ok ? 'ok   ' : 'FAIL ') + name + (ok || !extra ? '' : '   [' + extra + ']'));
  const cur = () => location.hash.replace(/^#\//, '');
  /* 应用真正走到哪一屏。改地址栏之后 hashchange 是异步的，不能只看 location.hash */
  const at = id => { const t = text('#trackIdx'), i = parseInt(t, 10) - 1; return t !== '' && !!(window.DEMO.STEPS[i] && window.DEMO.STEPS[i].id === id); };
  const stepIs = id => log('step ' + id, cur() === id, cur());
  const text = s => { const e = $(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const until = async (fn, ms) => { const t0 = Date.now(); do { if (fn()) return true; await sleep(80); } while (Date.now() - t0 < (ms || 6000)); return !!fn(); };
  const click = async (sel, ms) => {
    const el = $(sel);
    if (!el) { log('click ' + sel, false, 'not found at ' + cur()); return false; }
    el.click(); if (ms) await sleep(ms); return true;
  };
  const next = async () => { $('#nextBtn').click(); await sleep(250); };
  const arrived = async id => { await until(() => cur() === id, 4000); stepIs(id); };

  /* ---- 采购 ---- */
  location.hash = '#/buy-today'; await until(() => at('buy-today') && !!$('#app .d-brief'), 3000); stepIs('buy-today');
  await click('#app [data-next]', 250); stepIs('buy-shoot');
  log('还没拍', !!$('.d-cam-view[data-act="shoot"]'));
  await click('.d-shutter', 250); log('拍了一张', !!$('.d-cam-view.is-done') && !!$('[data-act="recognize"]'));
  await click('[data-act="recognize"]'); await arrived('buy-review');
  await click('[data-act="review-next"]', 250); stepIs('buy-review'); log('有疑点时走不了', $('#toast').classList.contains('on'), text('#toast'));
  log('疑点 2 处', text('.d-flagpill') === '2 处待确认', text('.d-flagpill'));
  await click('[data-fix="qty70"]', 250); log('疑点 1 处', text('.d-flagpill') === '1 处待确认', text('.d-flagpill'));
  await click('[data-fix="price"]', 250); log('疑点清零', text('.d-flagpill') === '都确认了', text('.d-flagpill'));
  await click('[data-act="review-next"]', 250); stepIs('buy-photos');
  log('照片 5 张', text('#phN') === '5', text('#phN'));
  await click('.d-slot:not(.has)', 250); log('补拍一张', text('#phN') === '6', text('#phN'));
  await click('#app [data-next]', 250); stepIs('buy-submit');
  await click('[data-act="submit"]'); log('已提交', await until(() => !!$('#app .d-ok'), 6000), text('#toast'));
  await click('#app [data-next]', 250); stepIs('wh-inbox');

  /* ---- 库房 ---- */
  await click('.d-inbox', 250); stepIs('wh-check');
  log('点数 183', text('#rkN') === '183', text('#rkN') + ' | ' + text('.d-foot-note'));
  await click('[data-act="recv"][data-d="-1"]', 120); log('减一', text('#rkN') === '182' && /点数 182 · 瑕疵 1 · 入库 181/.test(text('.d-foot-note')), text('#rkN') + ' | ' + text('.d-foot-note'));
  await click('[data-act="recv"][data-d="1"]', 120); log('加一', text('#rkN') === '183', text('#rkN'));
  await click('[data-act="inbound"]'); await arrived('wh-done');
  await click('#app [data-next]', 250); stepIs('hq-price');

  /* ---- 总部 ---- */
  await click('[data-act="price-remind"]', 120); log('没定价会提醒', /还有 5 款没定价/.test(text('#pcToast')), text('#pcToast'));
  await click('[data-act="price-row"]', 250); log('定了一款', /已定价 1 \/ 5/.test(text('.pc-foot')), text('.pc-foot'));
  await click('.pc-tbl tr[data-s="2"]', 250); log('选中西裤', /直筒西裤/.test(text('.pc-preview > b')), text('.pc-preview > b'));
  await click('[data-act="price-apply"]', 250); log('五款都定了', /已定价 5 \/ 5/.test(text('.pc-foot')), text('.pc-foot'));
  await click('.pc-foot [data-next]', 250); stepIs('hq-label');
  const attr0 = text('.d-label.is-big .lb-attr');
  await click('.pc-chips .pc-chip:nth-child(3)', 250); log('换色码换价签', text('.d-label.is-big .lb-attr') !== attr0, attr0 + ' → ' + text('.d-label.is-big .lb-attr'));
  await click('[data-act="print"]'); log('打印完', await until(() => !!$('.pc-printing.is-ok'), 9000), text('.pc-printing'));
  await click('.pc-foot [data-next]', 250); stepIs('hq-listed');
  await click('[data-act="pick-color"][data-i="1"]', 250); log('选黑色', !!$('.cm-swatch.on[data-i="1"]'), text('.cm-swatch.on'));
  await click('[data-act="pick-size"][data-i="3"]', 250); log('选 XL', text('.cm-stock').indexOf('总仓发货') === 0, text('.cm-stock'));
  await next(); stepIs('tr-pack');

  /* ---- 调拨 ---- */
  log('没核对发不了', !!$('#app [data-act="ship"][disabled]'));
  /* 这一屏进屏后会逐行自动打勾，所以点完立刻读数 */
  const pk0 = +text('#pkN');
  await click('.d-tr:not(.on)'); log('点一行勾一行', +text('#pkN') === pk0 + 1, pk0 + ' → ' + text('#pkN'));
  await click('[data-act="pack-all"]', 250); log('全部核对', text('#pkN') === '6' && !$('#app [data-act="ship"][disabled]'), text('#pkN'));
  await click('[data-act="ship"]'); log('已发货', await until(() => !!$('#app .d-ok'), 6000));
  await click('#app [data-next]', 250); stepIs('tr-receive');
  await click('[data-act="receive"]'); log('已收货', await until(() => !!$('#app .d-ok'), 6000) && /\+40/.test(text('.d-ok-stats')), text('#toast'));
  await click('#app [data-next]', 250); stepIs('sale-today');

  /* ---- 门店销售 ---- */
  await click('[data-act="go-scan"]'); stepIs('sale-scan');
  log('购物车是空的', $$('.d-cart .d-ci').length === 0 && !!$('.d-cam-view[data-act="scan"]'), $$('.d-cart .d-ci').length + ' 件');
  /* 这一屏进屏后会自动扫入三件。下面两步点完立刻读数，中间不让出线程，自动扫码插不进来 */
  await click('.d-cam-view'); log('手扫一件', $$('.d-cart .d-ci').length === 1, text('.d-cart header'));
  log('自动扫满三件', await until(() => $$('.d-cart .d-ci').length === 3, 7000) && /2,144/.test(text('.d-cart header')), text('.d-cart header'));
  log('满三件后不再扫', !$('.d-cam-view[data-act="scan"]') && !$('.d-cam-row [data-act="scan"]'));
  await click('.d-cam-row [data-next]', 250); stepIs('sale-qr');
  await click('#app [data-next]', 250); stepIs('cust-pay');
  await click('[data-act="pay"]'); log('支付中', text('.cm-btn.is-pay').indexOf('正在支付') === 0);
  log('已支付', await until(() => !!$('.cm-ok'), 6000));
  await click('.cm-next [data-next]', 250); stepIs('cust-add');
  log('顾问是苏晴', /苏晴/.test(text('.cm-adv-row')), text('.cm-adv-row'));
  await click('[data-act="add-wecom"]', 250); log('已加企微', !!$('.cm-add.done'));
  await click('.cm-next [data-next]', 250); stepIs('sale-done');
  log('订单页看得到已加微', /已加企微/.test(text('.d-ledger')));
  await click('[data-act="deliver"]'); log('已交付', await until(() => !!$('#app .d-ok'), 6000) && /业绩 \+¥2,144/.test(text('.d-ledger')));
  await click('#app [data-next]', 250); stepIs('wx-open');

  /* ---- 企微副驾 ---- */
  log('副驾自动展开', await until(() => !!$('#wxBody .cx') && !/no-cx/.test($('#wxBody .wx-main').className), 6000));
  await click('[data-wx="rec"]', 250); stepIs('wx-restock');
  log('推荐页签亮着', !!$('.cx-tab.on[data-tab="rec"]'));
  await click('[data-wx="card"]', 250); log('发出商品卡', $$('#wxMsgs .wx-card').length === 1, $$('#wxMsgs .wx-card').length);
  location.hash = '#/wx-open'; await until(() => at('wx-open') && !!$('#wxBody .cx'), 6000); stepIs('wx-open');
  log('回到这一屏状态重来', $$('#wxMsgs .wx-card').length === 0 && !!$('.cx-tab.on[data-tab="follow"]'));
  await click('[data-wx="toggle"]', 250); log('副驾收起', /no-cx/.test($('#wxBody .wx-main').className) && !$('#wxBody .cx'));
  await click('[data-wx="toggle"]', 250); log('副驾展开', !/no-cx/.test($('#wxBody .wx-main').className) && !!$('#wxBody .cx'));
  await click('[data-wx="next"]', 250); stepIs('wx-followup');
  await click('[data-wx="insight"]'); log('洞察进行中', text('.cx-statusline').length > 0);
  log('话术起草完', await until(() => /周姐/.test(text('.cx-payload-body')) && !!$('.cx-send[data-wx="send"]:not([disabled])'), 9000), text('.cx-payload-body').slice(0, 24));
  await click('[data-wx="swap"]', 250); log('换一版', text('.cx-payload-body').indexOf('周姐，前几天') === 0);
  await click('[data-wx="swap"]', 250); log('换回来', text('.cx-payload-body').indexOf('周姐，大衣') === 0);
  await click('[data-wx="send"]', 250); log('递到输入框', /周姐/.test(text('.wx-input')) && !$('.wx-sendbtn[disabled]'));
  await click('[data-wx="chat-send"]', 250); log('本人在企微里发出', $$('#wxMsgs .wx-row.me .wx-bub').length === 2, $$('#wxMsgs .wx-row.me .wx-bub').length + ' 条是我发的');
  await next(); stepIs('wx-restock');
  log('推荐页签亮着', !!$('.cx-tab.on[data-tab="rec"]') && $$('#wxMsgs .wx-card').length === 0);
  await click('[data-wx="card"]', 250); log('发出商品卡', $$('#wxMsgs .wx-card').length === 1 && !$('.cx-act[data-i="0"]:not([disabled])'));
  await click('[data-wx="card"][data-i="1"]', 250); log('再发一张', $$('#wxMsgs .wx-card').length === 2, $$('#wxMsgs .wx-card').length);
  await next(); stepIs('boss-trace');

  /* ---- 老板看板 ---- */
  await click('.pc-tl-node[data-i="2"]', 250); log('追溯节点', text('.pc-tl-main em') === '线上线下同时可售', text('.pc-tl-main em'));
  await click('.pc-foot [data-next]', 250); stepIs('boss-board');
  await click('[data-act="restart"]', 250); stepIs('buy-today');

  /* ---- 外壳：路由、键盘、总览、快跳、解说、自动播放 ---- */
  location.hash = '#/boss-board'; await until(() => at('boss-board'), 4000);
  log('地址栏直达，到头后禁用', !!$('#nextBtn[disabled]') && !!$('#prevBtn:not([disabled])'));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await until(() => at('boss-trace'), 3000); stepIs('boss-trace');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await until(() => at('boss-board'), 4000); stepIs('boss-board');
  await click('[data-view-btn="overview"]', 300);
  const missing = $$('.ov-card img').filter(i => !i.naturalWidth).length;
  log('总览', $('.stage').dataset.view === 'overview' && !$('#overview').hidden && $$('.ov-card').length === 24, $$('.ov-card').length + ' 张，' + missing + ' 张缩略图没加载出来');
  await click('[data-ov="sale-scan"]', 250); stepIs('sale-scan'); log('回到演示', $('.stage').dataset.view === 'story' && $('#overview').hidden);
  await click('[data-jump="5"]', 250); stepIs('wx-open');
  await click('[data-jump="0"]', 250); stepIs('buy-today');
  log('解说默认开', /解说 开/.test(text('#narBtn')));
  await click('[data-act="nar-toggle"]', 120); log('解说关', /解说 关/.test(text('#narBtn')) && !!$('#narBox.is-off'));
  await click('[data-act="nar-toggle"]', 120); log('解说再开', /解说 开/.test(text('#narBtn')));
  await click('[data-nar-rate="1.5"]', 120); log('倍速 1.5', $('[data-nar-rate="1.5"]').getAttribute('aria-pressed') === 'true');
  await click('#playBtn', 120); log('自动播放开', /暂停/.test(text('#playLab')));
  await click('#playBtn', 120); log('自动播放关', /自动播放/.test(text('#playLab')));
  const dots = $$('#groups .sg').map(g => g.querySelectorAll('.dot').length);
  log('步骤条 24 点 7 组', dots.reduce((a, b) => a + b, 0) === 24 && dots.length === 7, dots.join('+'));
  log('解说放的是配音文件，不是浏览器语音', /正在朗读/.test(text('#narState')) && !/浏览器语音/.test(text('#narState')), text('#narState'));

  const fails = out.filter(l => l.startsWith('FAIL')).length;
  return out.join('\n') + '\n\n' + (fails ? fails + ' 项没过（共 ' + out.length + ' 项）' : '全部通过（' + out.length + ' 项）');
})()
