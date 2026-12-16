// 候補（POS の上位単品）の画面と、管理の「候補の取り込み」。KeikakuCand.render(host, ctx)・KeikakuCand.adminCard(card, ctx)
//   候補＝前年の POS の売上の順（よく売れた＝続ける、ではない）。足すと計画の出発点になる。
//   インストアの品はエリアごとに1つの番号にそろえる。ずれている店を名指しで出し、バイヤーが選ぶ（だれ・いつが残る・選び直せる）。
//   エリアをまたいで同じ品にするのは、バイヤーが結んだときだけ。店の名前は、ログインの内側（窓口が渡した物）だけで使う。
//   画面に入れる字は、すべて textContent・value で入れる。
(function (root) {
  'use strict';
  var P = root.PlanCore, SN = root.SearchNorm || null;
  var C = null;                                         // ctx（room.js から）
  var S = { dept: '', sub: 'list', area: '全部', only: 'all', sel: Object.create(null), withLy: true, misAll: false, data: Object.create(null), loading: Object.create(null), keys: Object.create(null) };
  var SUBS = [['list', '候補'], ['mis', 'ずれている店'], ['fix', '直してほしい店の一覧'], ['link', 'エリアをまたいで結ぶ']];
  var PICKS = [['fix', '店に直してもらう'], ['same', '同じ品として扱う'], ['other', '別の品'], ['', 'まだ']];
  var ST_LABEL = { ok: '合っている', code: '番号が違う', clash: '同じ番号で名前が違う' };

  function el() { return C.el.apply(null, arguments); }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function fmt(n) { return P.fmt(n || 0); }

  // ---------------- データ ----------------
  function depts() { return C.deptNames().filter(function (d) { return C.meta().cand && C.meta().cand[d]; }); }
  function curDept() {
    var list = depts(), d = C.dept();
    if (d !== '全部門' && list.indexOf(d) >= 0) return d;
    if (S.dept && list.indexOf(S.dept) >= 0) return S.dept;
    return list[0] || '';
  }
  function load(dept, force) {
    if (!force && S.data[dept]) return Promise.resolve(S.data[dept]);
    if (S.loading[dept] && !force) return S.loading[dept];
    var p = C.api('getCandidates', { dept: dept }).then(function (d) { S.data[dept] = prep(d); delete S.loading[dept]; return S.data[dept]; }, function (e) { delete S.loading[dept]; throw e; });
    S.loading[dept] = p; return p;
  }
  /** 引きやすい形に（店の名前・選び・正しい番号） */
  function prep(d) {
    d.store = Object.create(null); (d.meta ? d.meta.stores : []).forEach(function (s) { d.store[s.no] = s; });
    d.pick = Object.create(null); d.code = Object.create(null);
    d.picks.forEach(function (x) { if (x.kind === 'shop') d.pick[x.key + '|' + x.s] = x; else if (x.kind === 'code' && x.pick) d.code[x.key] = x; });
    d.byKey = Object.create(null); d.items.forEach(function (c) { d.byKey[c.key] = c; });
    return d;
  }
  function storeName(d, no) { var s = d.store[no]; return s ? s.name : '店 ' + no; }
  function storeOrder(d, no) { var s = d.store[no]; return s ? s.order : 9999; }
  /** この品のエリアの正しい番号（バイヤーが選んだ番号、無ければ見立て） */
  function codeOf(d, c) { var x = d.code[c.key]; return x ? x.pick : c.code; }
  /** 店ごとの見比べ: 正しい番号から見て、合っている・番号が違う・同じ番号で名前が違う */
  function rowsOf(d, c) {
    var code = codeOf(d, c);
    var base = c.shops.filter(function (e) { return e.kind !== 'clash' && e.code === code; })[0];
    var k = base ? base.k : '';
    var out = [];
    c.shops.forEach(function (e) {
      var st;
      if (e.kind === 'clash') { if (e.k !== k) return; st = 'clash'; } else st = e.k === k ? 'ok' : 'code';
      var p = d.pick[c.key + '|' + e.s];
      out.push({ e: e, st: st, pick: p ? p.pick : '', at: p ? p.at : '', by: p ? p.by : '' });
    });
    out.sort(function (a, b) { return (storeOrder(d, a.e.s) - storeOrder(d, b.e.s)) || ((a.st !== 'ok') - (b.st !== 'ok')) || (b.e.amt - a.e.amt); });
    return out;
  }
  /** 部門のずれ（まだ選んでいない・全部）と、直してほしい店の一覧 */
  function summary(d) {
    var open = [], all = [], fix = [];
    d.items.forEach(function (c) {
      if (c.kind !== '店内' || !c.shops) return;
      var rows = rowsOf(d, c).filter(function (r) { return r.st !== 'ok'; });
      if (!rows.length) return;
      all.push({ c: c, rows: rows });
      if (rows.some(function (r) { return !r.pick; })) open.push({ c: c, rows: rows });
      rows.forEach(function (r) { if (r.pick === 'fix') fix.push({ c: c, r: r }); });
    });
    return { open: open, all: all, fix: fix };
  }
  /** エリアごとに、まだ選んでいないずれの店（名指し）→ { エリア: { 店番号: 件数 } } */
  function storesByArea(list) {
    var by = Object.create(null);
    list.forEach(function (x) { x.rows.forEach(function (r) { if (r.pick) return; var m = by[x.c.area] || (by[x.c.area] = Object.create(null)); m[r.e.s] = (m[r.e.s] || 0) + 1; }); });
    return by;
  }
  function inPlan(c) {
    return C.items().some(function (it) { return it.src === c.key || (c.kind === 'JAN' && (it.area || P.AREA_ALL) === P.AREA_ALL && it.jan === c.code); });
  }
  function hitQ(c) {
    var q = (C.q() || '').trim(); if (!q) return true;
    if (/^\d{3,}$/.test(q) && c.code.indexOf(q) >= 0) return true;
    if (!SN) return P.nfkc(c.name).toLowerCase().indexOf(P.nfkc(q).toLowerCase()) >= 0;
    var k = S.keys[c.key] || (S.keys[c.key] = SN.key(c.name));
    return SN.hit(k, SN.terms(q));
  }
  function areaOk(c) { return S.area === '全部' || (S.area === P.AREA_ALL ? c.kind === 'JAN' : c.area === S.area); }
  function check(c) { return !c.sure || !!(c.why && c.why.length); }

  // ---------------- 画面 ----------------
  function render(host, ctx) {
    C = ctx;
    var tok = C.token();
    var list = depts();
    host.appendChild(el('div', { class: 'tools' }, el('h2', { text: '1. 候補（POS の上位単品）' }), el('span', { class: 'hint', id: 'candHint', text: '' }), el('span', { class: 'sp' }),
      list.length ? el('button', { type: 'button', class: 'btn', id: 'candReload', text: '読み直す', on: { click: function () { var d = curDept(); if (d) { S.keys = Object.create(null); load(d, true).then(function () { C.rerender(); }, function (e) { C.pop($('#candReload'), e.message); }); } } } }) : null));
    if (!list.length) {
      var eb = el('div', { class: 'candempty' }); host.appendChild(eb);
      emptyCard(eb, 'まだ候補がありません', C.me().admin ? '管理の画面の「候補の取り込み」で、部門ごとのファイルを入れます。' : '管理者が POS の候補を取り込むと、ここに出ます。計画は「2. 計画を書く」で手でも書けます。');
      C.done(); return;
    }
    var dept = curDept(); S.dept = dept;
    if (C.dept() === '全部門' && list.length > 1) {
      host.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '候補の部門' }, el('span', { class: 'hint', text: '部門' }), list.map(function (d) {
        return el('button', { type: 'button', class: 'chip' + (d === dept ? ' on' : ''), 'aria-pressed': String(d === dept), text: d, on: { click: function () { S.dept = d; C.rerender(); } } });
      })));
    }
    host.appendChild(el('p', { class: 'caution', text: '前年に売れた順です。よく売れた＝続ける、ではありません（特売・数量限定の品も入ります）。続けるかはバイヤーが決めます。' }));
    var body = el('div', { id: 'candBody' }); host.appendChild(body);
    (function go() {
      var w = C.waitIn(body, '候補を読んでいます…', true);
      load(dept).then(function (d) {
        w.end(); if (tok !== C.token()) return;
        draw(body, d);
        C.done();
      }, function (e) {
        w.end(); if (tok !== C.token()) return;
        if (root.Mitsubachi && /^(NET|TIMEOUT|BUSY)$/.test(e.code || '')) root.Mitsubachi.error(body, { title: '候補を読めませんでした', text: e.message, retryLabel: 'もう一度', onRetry: function () { C.clear(body); go(); } });   // やり直せば直る
        else body.appendChild(el('p', { class: 'bad', text: e.message || '候補を読めませんでした' }));
        C.done();
      });
    })();
  }
  /** 空（止まったハチ・ひとこと・次の一手）。部品が読めない端末では字だけ */
  function emptyCard(host, title, text, label, to) {
    var admin = C.me().admin; label = label || (admin ? '候補の取り込みを開く' : '計画を書く'); to = to || (admin ? 'upload' : 'plan');
    if (root.Mitsubachi) { root.Mitsubachi.empty(host, { title: title, text: text, actionLabel: label, onAction: function () { C.jump(to); } }); return; }
    host.appendChild(el('div', { class: 'stage' }, el('h3', { text: title }), el('p', { class: 'note', text: text })));
  }
  function draw(body, d) {
    C.clear(body);
    if (!d.meta) { emptyCard(body, 'この部門の候補はまだありません', C.me().admin ? '管理の画面の「候補の取り込み」で、この部門のファイルを入れます。' : '管理者が POS の候補を取り込むと、ここに出ます。'); return; }
    var sm = summary(d);
    var nCheck = d.items.filter(check).length;
    var hint = $('#candHint'); if (hint) hint.textContent = d.dept + '・前年 ' + d.meta.base + '・' + d.items.length + ' 品';
    var os = storesByArea(sm.open);
    var nOpen = Object.keys(os).reduce(function (s, a) { return s + Object.keys(os[a]).length; }, 0);
    var counts = { list: d.items.length + ' 品', mis: nOpen + ' 店', fix: sm.fix.length + ' 件', link: groupsOf(d).length + ' 組' };
    body.appendChild(el('div', { class: 'tabs', role: 'tablist', 'aria-label': '候補の見方' }, SUBS.map(function (x) {
      var on = S.sub === x[0];
      return el('button', { type: 'button', role: 'tab', class: 'tab' + (on ? ' on' : '') + (x[0] === 'mis' && nOpen ? ' warn' : ''), 'aria-selected': String(on), id: 'ct-' + x[0], 'data-sub': x[0],
        on: { click: function () { S.sub = x[0]; draw(body, d); } } }, x[1], el('span', { class: 'cnt', text: counts[x[0]] }));
    })));
    var areas = d.meta.areas || [];
    if (S.sub !== 'fix') {
      var achips = ['全部'].concat(S.sub === 'list' ? [P.AREA_ALL] : [], areas);
      if (achips.indexOf(S.area) < 0) S.area = '全部';
      body.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': 'エリア' }, el('span', { class: 'hint', text: 'エリア' }), achips.map(function (a) {
        return el('button', { type: 'button', class: 'chip' + (a === S.area ? ' on' : ''), 'aria-pressed': String(a === S.area), 'data-area': a, text: a === P.AREA_ALL ? '全社（JAN）' : a, on: { click: function () { S.area = a; draw(body, d); } } });
      })));
    }
    var pane = el('div', { id: 'candPane' }); body.appendChild(pane);
    if (S.sub === 'mis') drawMis(pane, d, sm, os);
    else if (S.sub === 'fix') drawFix(pane, d, sm);
    else if (S.sub === 'link') drawLink(pane, d);
    else drawList(pane, d, nCheck);
  }

  // ---- 候補の一覧（選んで計画へ足す） ----
  function drawList(pane, d, nCheck) {
    var cls = Object.create(null); d.meta.classes.forEach(function (k) { cls[k.code] = k.name; });
    var w = C.canWrite(d.dept);
    pane.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '出す品' }, el('span', { class: 'hint', text: '出す品' }), [['all', '全部'], ['check', '確かめて ' + nCheck], ['out', '計画にない品']].map(function (x) {
      return el('button', { type: 'button', class: 'chip' + (S.only === x[0] ? ' on' : '') + (x[0] === 'check' && nCheck ? ' warn' : ''), 'aria-pressed': String(S.only === x[0]), 'data-only': x[0], text: x[1], on: { click: function () { S.only = x[0]; draw($('#candBody'), d); } } });
    })));
    var list = d.items.filter(function (c) { return areaOk(c) && hitQ(c) && (S.only !== 'check' || check(c)) && (S.only !== 'out' || !inPlan(c)); });
    var bar = el('div', { class: 'acts candbar' });
    var addB = el('button', { type: 'button', class: 'btn pri', id: 'cAdd', 'data-help': 'cAdd', disabled: true, text: '選んだ品を計画に足す（0 品）' });
    var ly = el('input', { type: 'checkbox', id: 'cWithLy' }); ly.checked = S.withLy;
    var linkB = el('button', { type: 'button', class: 'btn', id: 'cLinkSel', 'data-help': 'lLink', disabled: true, text: 'エリアをまたいで結ぶ' });
    if (w) { bar.appendChild(addB); bar.appendChild(el('label', { class: 'ck', 'data-help': 'cWithLy' }, ly, ' 前年の数量を月に入れる（あとで直す）')); bar.appendChild(linkB); }
    else bar.appendChild(el('span', { class: 'hint', text: '見るだけ（足すのは担当のバイヤー）' }));
    bar.appendChild(el('span', { class: 'hint', id: 'candCount', text: list.length + ' 品' + (C.q() ? '（「' + C.q() + '」で探した）' : '') }));
    pane.appendChild(bar);
    var tb = el('tbody');
    var head = el('tr', { class: 'hd' },
      el('th', { class: 'stick l', 'data-help': 'name' }, w ? el('input', { type: 'checkbox', id: 'cAll', 'aria-label': '出ている品を全部選ぶ' }) : null, w ? ' 品名' : '品名', el('span', { class: 'unit', text: '確かめて＝中を見る' })),   // 選ぶ印は品名の列の中（左の列を送っても残す）
      el('th', { 'data-help': 'cRank', text: '順位' }),
      el('th', { class: 'l', 'data-help': 'cKind', text: 'エリア' }), el('th', { class: 'l', 'data-help': 'cCode', text: '番号' }), el('th', { class: 'l', 'data-help': 'cat', text: '分類' }),
      el('th', { 'data-help': 'price' }, '平均売価', el('span', { class: 'unit', text: '円' })), el('th', { 'data-help': 'cLy' }, '前年の数量', el('span', { class: 'unit', text: '4月〜翌3月' })),
      el('th', { 'data-help': 'cLy' }, '前年の売上', el('span', { class: 'unit', text: '千円' })), el('th', { 'data-help': 'cStores', text: '店' }), el('th', { class: 'l', text: '計画' }));
    list.forEach(function (c) {
      var inP = inPlan(c);
      var nm = el('td', { class: 'stick l nm' }, w ? el('input', { type: 'checkbox', class: 'csel', 'aria-label': c.name + ' を選ぶ' }) : null, w ? ' ' : null, el('b', { text: c.name }));
      if (check(c)) nm.appendChild(el('span', { class: 'badge chk', 'data-help': 'cCheck', text: '確かめて' }));
      if (c.why && c.why.length) nm.appendChild(el('span', { class: 'sub', text: c.why.join('・') }));
      if (c.twins && c.twins.length) nm.appendChild(el('span', { class: 'sub', text: 'ほかのエリアに同じ名前の品（結ぶかはバイヤー）' }));
      tb.appendChild(el('tr', { 'data-key': c.key, class: inP ? 'inplan' : null },
        nm, el('td', { class: 'num', text: String(c.rank) }),
        el('td', { class: 'l', text: c.kind === 'JAN' ? '全社' : c.area }),
        el('td', { class: 'l code' }, c.kind === 'JAN' ? c.code : codeOf(d, c), c.kind === '店内' && !d.code[c.key] ? el('span', { class: 'tag', text: '見立て' }) : null),
        el('td', { class: 'l' }, cls[c.cat] ? c.cat + ' ' + cls[c.cat] : c.cat, c.sure ? null : el('span', { class: 'badge chk', text: '分かれる' })),
        el('td', { class: 'num', text: fmt(c.price) }), el('td', { class: 'num', text: fmt(P.sum(c.ly, P.OPS_FROM, P.NM)) }), el('td', { class: 'num', text: P.kyen(c.amt) }),
        el('td', { class: 'num', text: String(c.stores) }), el('td', { class: 'l in', text: inP ? '入っている' : '' })));
    });
    pane.appendChild(el('div', { class: 'tbl-wrap', id: 'candWrap' }, el('table', { class: 'g', id: 'tCand' }, el('thead', null, head), tb)));
    if (!list.length) pane.appendChild(el('p', { class: 'empty', text: '当てはまる品がありません。' }));
    function selKeys() { return Object.keys(S.sel).filter(function (k) { return S.sel[k] && d.byKey[k]; }); }
    function sync() {
      var ks = selKeys();
      var addable = ks.filter(function (k) { return !inPlan(d.byKey[k]); });
      addB.textContent = '選んだ品を計画に足す（' + addable.length + ' 品）'; addB.disabled = !addable.length;
      var inst = ks.map(function (k) { return d.byKey[k]; }).filter(function (c) { return c.kind === '店内'; });
      var areas = inst.map(function (c) { return c.area; });
      linkB.disabled = !(inst.length >= 2 && inst.length === ks.length && areas.every(function (a, i) { return areas.indexOf(a) === i; }));
    }
    $$('input.csel', tb).forEach(function (cb) { cb.checked = !!S.sel[cb.closest('tr').getAttribute('data-key')]; });
    tb.addEventListener('change', function (e) { var cb = e.target; if (!cb.classList.contains('csel')) return; S.sel[cb.closest('tr').getAttribute('data-key')] = cb.checked; sync(); });
    var all = $('#cAll'); if (all) all.addEventListener('change', function () { $$('input.csel', tb).forEach(function (cb) { cb.checked = all.checked; S.sel[cb.closest('tr').getAttribute('data-key')] = all.checked; }); sync(); });
    ly.addEventListener('change', function () { S.withLy = ly.checked; });
    addB.addEventListener('click', function () {
      var keys = selKeys().filter(function (k) { return !inPlan(d.byKey[k]); }); if (!keys.length) return;
      var bw = C.btnWait(addB, '足しています…'); var op = C.newOpId(); var t0 = performance.now();
      C.enqueue(function () { return C.api('addFromCandidates', { dept: d.dept, year: C.year(), keys: keys, withLy: S.withLy, opId: op }); }).then(function (r) {
        bw.end();
        if (!r.ok) { C.pop(addB, r.message || '足せませんでした'); return; }
        C.setItems(r.items); C.perf('candAdd', performance.now() - t0);
        Object.keys(S.sel).forEach(function (k) { S.sel[k] = false; });
        draw($('#candBody'), d);
        C.pop($('#cAdd'), '計画に ' + r.added + ' 品を足しました' + (r.skipped.length ? '（もう計画にある ' + r.skipped.length + ' 品は足していません）' : '') + '。「2. 計画を書く」で月の数量を直します。', true);
      }, function (e) { bw.end(); C.pop(addB, e.message || '足せませんでした（もう一度押しても、二重には入りません）'); });
    });
    linkB.addEventListener('click', function () { link(d, selKeys(), linkB); });
    sync();
  }

  // ---- ずれている店（見比べる・その場で選ぶ・選んだ記録） ----
  function misHead(box, d, os) {
    var any = false;
    (d.meta.areas || []).forEach(function (a) {
      if (S.area !== '全部' && a !== S.area) return;
      var m = os[a]; if (!m) return; any = true;
      var nos = Object.keys(m).map(Number).sort(function (x, y) { return storeOrder(d, x) - storeOrder(d, y); });
      box.appendChild(el('div', { class: 'who' }, el('b', { text: a + '　ずれている店 ' + nos.length + ' 店：' }), nos.map(function (no) { return storeName(d, no) + '（' + m[no] + '）'; }).join('・')));
    });
    if (!any) box.appendChild(el('div', { text: 'まだ選んでいない「ずれている店」はありません。' }));
    box.appendChild(el('div', { class: 'why', text: 'インストアの番号は店で登録するため、同じ品でも店で違うことがあります。エリアの中では1つの番号にそろえます（エリアをまたぐと、同じ番号でも別の品になりうるため）。' }));
  }
  function drawMis(pane, d, sm, os) {
    var head = el('div', { class: 'alert', id: 'misHead', role: 'status' }); misHead(head, d, os); pane.appendChild(head);
    var w = C.canWrite(d.dept);
    pane.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '出す品' },
      el('button', { type: 'button', class: 'chip' + (!S.misAll ? ' on' : ''), 'aria-pressed': String(!S.misAll), text: 'まだ選んでいない ' + sm.open.length + ' 品', on: { click: function () { S.misAll = false; draw($('#candBody'), d); } } }),
      el('button', { type: 'button', class: 'chip' + (S.misAll ? ' on' : ''), 'aria-pressed': String(S.misAll), text: '全部 ' + sm.all.length + ' 品', on: { click: function () { S.misAll = true; draw($('#candBody'), d); } } }),
      el('span', { class: 'hint', text: w ? '店ごとに選ぶと、すぐ保存（だれ・いつが残る・選び直せる）' : '見るだけ' })));
    var list = (S.misAll ? sm.all : sm.open).filter(function (x) { return (S.area === '全部' || x.c.area === S.area) && hitQ(x.c); });
    var box = el('div', { id: 'misList' }); pane.appendChild(box);
    if (!list.length) { box.appendChild(el('p', { class: 'empty', text: '当てはまる品がありません。' })); return; }
    var tok = C.token(), i = 0;
    (function step(n) {
      if (tok !== C.token()) return;
      var frag = document.createDocumentFragment();
      for (var k = 0; k < n && i < list.length; k++, i++) frag.appendChild(misCard(d, list[i].c, w));
      box.appendChild(frag);
      if (i < list.length) setTimeout(function () { step(20); }, 0);
    })(12);
  }
  function whenText(x) { return x && x.at ? x.at.slice(5, 16) + (x.by ? '・' + x.by : '') : ''; }
  function misCard(d, c, w) {
    var rows = rowsOf(d, c), code = codeOf(d, c);
    var codes = []; c.shops.forEach(function (e) { if (e.kind !== 'clash' && codes.indexOf(e.code) < 0) codes.push(e.code); });
    var nUse = function (cd) { return c.shops.filter(function (e) { return e.kind !== 'clash' && e.code === cd; }).length; };
    var sel = el('select', { class: 'mcode', 'data-help': 'mCode', 'aria-label': c.name + '（' + c.area + '）の正しい番号', disabled: w ? null : true }, codes.map(function (cd) {
      return el('option', { value: cd, text: cd + '（' + nUse(cd) + ' 店）' + (cd === c.code ? '・見立て' : '') });
    }));
    sel.value = code;
    var picked = d.code[c.key];
    var card = el('div', { class: 'mcard', 'data-key': c.key },
      el('div', { class: 'mh' }, el('b', { text: c.name }), el('span', { class: 'tag area', text: c.area }), el('span', { class: 'hint', text: '前年の売上 ' + P.kyen(c.amt) + ' 千円・' + (inPlan(c) ? '計画に入っている' : '計画にない') }),
        el('span', { class: 'sp' }), el('label', { class: 'hint' }, 'このエリアの正しい番号 ', sel), picked ? el('span', { class: 'hint', text: '（選んだ ' + whenText(picked) + '）' }) : el('span', { class: 'tag', text: '見立て' })));
    var tb = el('tbody');
    rows.forEach(function (r) {
      var e = r.e, bad = r.st !== 'ok';
      var pickCell = el('td', { class: 'l picks', 'data-help': bad ? 'mPick' : null });
      if (bad) {
        if (w) PICKS.forEach(function (p) {
          var rb = el('input', { type: 'radio', name: 'pk-' + c.key + '-' + e.s + '-' + e.kind, value: p[0], 'data-s': String(e.s) }); rb.checked = r.pick === p[0];
          pickCell.appendChild(el('label', { class: 'pk' }, rb, ' ' + p[1]));
        });
        else pickCell.textContent = r.pick ? PICKS.filter(function (p) { return p[0] === r.pick; })[0][1] : 'まだ';
      }
      tb.appendChild(el('tr', { class: bad ? 'mis ' + r.st : 'ok', 'data-s': String(e.s) },
        el('td', { class: 'stick l', text: storeName(d, e.s) }), el('td', { class: 'l code', text: e.code }), el('td', { class: 'l', text: e.name }),
        el('td', { class: 'num', text: P.kyen(e.amt) }), el('td', { class: 'l st', 'data-help': 'mKind', text: ST_LABEL[r.st] }),
        pickCell, el('td', { class: 'l when', text: whenText(r) })));
    });
    card.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g mt' }, el('thead', null, el('tr', null,
      el('th', { class: 'stick l', text: '店' }), el('th', { class: 'l', text: '店の番号' }), el('th', { class: 'l', text: '店での名前' }), el('th', null, '前年の売上', el('span', { class: 'unit', text: '千円' })),
      el('th', { class: 'l', text: 'どうずれているか' }), el('th', { class: 'l', text: 'どうするか' }), el('th', { class: 'l', text: '選んだ時刻' }))), tb)));
    if (w) {
      tb.addEventListener('change', function (ev) {
        var rb = ev.target; if (rb.type !== 'radio') return;
        var s = Number(rb.getAttribute('data-s')), pk = rb.value, prev = d.pick[c.key + '|' + s];
        $$('tr[data-s="' + s + '"] input[value="' + pk + '"]', tb).forEach(function (x) { x.checked = true; });   // 同じ店の行は同じ選び
        C.enqueue(function () { return C.api('setPick', { dept: d.dept, year: C.year(), kind: 'shop', key: c.key, s: s, pick: pk, opId: C.newOpId() }); }).then(function (r) {
          if (!r.ok) { C.pop(rb, r.message || '選べませんでした'); return; }
          d.pick[c.key + '|' + s] = r.pick;
          $$('tr[data-s="' + s + '"] td.when', tb).forEach(function (x) { x.textContent = whenText(r.pick); });
          refreshCounts(d);
        }, function (e) {
          C.pop(rb, e.message || '選べませんでした');
          $$('tr[data-s="' + s + '"] input[value="' + (prev ? prev.pick : '') + '"]', tb).forEach(function (x) { x.checked = true; });
        });
      });
      var byKey = false, tm = 0, sent = codeOf(d, c);   // 矢印で動かしている間は送らない（手で選んだとき・Enter・離れたときに1回）
      sel.addEventListener('keydown', function (e) { if (/^(Arrow|Page|Home|End)/.test(e.key) || e.key.length === 1) byKey = true; if (e.key === 'Enter') { e.preventDefault(); sendCode(); } });
      sel.addEventListener('blur', function () { if (tm) sendCode(); });
      sel.addEventListener('change', function () { clearTimeout(tm); tm = 0; if (!byKey) { sendCode(); return; } tm = setTimeout(sendCode, 600); });
      var sendCode = function () {
        clearTimeout(tm); tm = 0; if (sel.value === sent) return; sent = sel.value;
        var v = sel.value === c.code ? '' : sel.value;
        C.enqueue(function () { return C.api('setPick', { dept: d.dept, year: C.year(), kind: 'code', key: c.key, code: v, opId: C.newOpId() }); }).then(function (r) {
          if (!r.ok) { C.pop(sel, r.message || '選べませんでした'); sel.value = sent = codeOf(d, c); return; }
          if (v) d.code[c.key] = r.pick; else delete d.code[c.key];
          if (r.items) C.mergeItems(r.items);
          refreshCounts(d); if (!card.parentNode) return;   // 見方を替えたあとの答え
          var nc = misCard(d, c, w), back = document.activeElement === sel; card.parentNode.replaceChild(nc, card); if (back) nc.querySelector('select').focus();
          C.pop(nc.querySelector('select'), v ? 'このエリアの番号を ' + v + ' にしました（計画の行の番号もそろえました）。' : '見立ての番号に戻しました。', true);
        }, function (e) { C.pop(sel, e.message || '選べませんでした'); sel.value = sent = codeOf(d, c); });
      };
    }
    return card;
  }
  /** 選んだあと: タブの数と、名指しの行だけ直す（一覧は描き直さない＝選んだ行が目の前から消えない） */
  function refreshCounts(d) {
    var sm = summary(d), os = storesByArea(sm.open);
    var n = Object.keys(os).reduce(function (s, a) { return s + Object.keys(os[a]).length; }, 0);
    var t = $('#ct-mis .cnt'); if (t) t.textContent = n + ' 店';
    var f = $('#ct-fix .cnt'); if (f) f.textContent = sm.fix.length + ' 件';
    var tab = $('#ct-mis'); if (tab) tab.classList.toggle('warn', n > 0);
    var head = $('#misHead'); if (head) { C.clear(head); misHead(head, d, os); }
  }

  // ---- 直してほしい店の一覧（店ごと・印刷・Excel） ----
  function fixRows(d, sm) {
    var seen = Object.create(null), rows = [];
    sm.fix.forEach(function (x) {
      var k = x.c.key + '|' + x.r.e.s + '|' + x.r.e.code + '|' + x.r.e.name; if (seen[k]) return; seen[k] = 1;
      rows.push({ s: x.r.e.s, store: storeName(d, x.r.e.s), area: x.c.area, name: x.c.name, code: codeOf(d, x.c), scode: x.r.e.code, sname: x.r.e.name, st: ST_LABEL[x.r.st], at: (x.r.at || '').slice(0, 16), amt: x.r.e.amt });
    });
    rows.sort(function (a, b) { return (storeOrder(d, a.s) - storeOrder(d, b.s)) || (b.amt - a.amt); });
    return rows;
  }
  function drawFix(pane, d, sm) {
    var rows = fixRows(d, sm);
    pane.appendChild(el('div', { class: 'acts' },
      el('button', { type: 'button', class: 'btn', id: 'fixPrint', text: '印刷する', disabled: rows.length ? null : true }),
      el('button', { type: 'button', class: 'btn', id: 'fixXlsx', text: 'Excel を落とす', disabled: rows.length ? null : true }),
      el('span', { class: 'hint', text: '「店に直してもらう」を選んだ店だけ。店ごとに分けています。' })));
    var box = el('div', { id: 'fixList', class: 'fixlist' });
    box.appendChild(el('h3', { text: '直してほしい店の一覧（' + d.dept + '・' + C.meta().label + '）' }));
    if (!rows.length) emptyCard(box, 'まだありません', '「ずれている店」で「店に直してもらう」を選ぶと、ここに載ります。', 'ずれている店を開く', 'mis');
    var by = []; rows.forEach(function (r) { var g = by[by.length - 1]; if (!g || g.s !== r.s) by.push(g = { s: r.s, store: r.store, area: r.area, rows: [] }); g.rows.push(r); });
    by.forEach(function (g) {
      var tb = el('tbody');
      g.rows.forEach(function (r) { tb.appendChild(el('tr', null, el('td', { class: 'stick l', text: r.name }), el('td', { class: 'l code', text: r.code }), el('td', { class: 'l code', text: r.scode }), el('td', { class: 'l', text: r.sname }), el('td', { class: 'l', text: r.st }), el('td', { class: 'l', text: r.at }))); });
      box.appendChild(el('div', { class: 'fixstore', 'data-s': String(g.s) }, el('h4', { text: g.store + '（' + g.area + '）' + g.rows.length + ' 件' }),
        el('div', { class: 'tbl-wrap' }, el('table', { class: 'g' }, el('thead', null, el('tr', null, ['品名（エリアの名前）', 'エリアの正しい番号', '店の番号', '店での名前', 'どうずれているか', '選んだ時刻'].map(function (h, i) { return el('th', { class: (i ? '' : 'stick ') + 'l', text: h }); }))), tb))));
    });
    box.appendChild(el('p', { class: 'ai-p', text: P.CREDIT }));
    pane.appendChild(box);
    $('#fixPrint').addEventListener('click', function () { document.body.classList.add('print-fix'); window.print(); setTimeout(function () { document.body.classList.remove('print-fix'); }, 500); });
    $('#fixXlsx').addEventListener('click', function () {
      var xb = $('#fixXlsx');
      var data = rows.map(function (r) { return [r.store, r.area, r.name, r.code, r.scode, r.sname, r.st, r.at]; });
      var files = P.simpleSheetFiles('直してほしい店', '直してほしい店の一覧（' + d.dept + '・' + C.meta().label + '）', ['店', 'エリア', '品名（エリアの名前）', 'エリアの正しい番号', '店の番号', '店での名前', 'どうずれているか', '選んだ時刻'], data, [10, 10, 28, 18, 18, 28, 18, 18]);
      Promise.resolve(root.YakuinZip.writeZip(files)).then(function (bytes) {
        var a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), download: '直してほしい店_' + d.dept + '_' + C.stamp() + '.xlsx' });
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        C.lastFix(bytes);
        C.pop(xb, '落としました（' + rows.length + ' 件）。', true);
      });
    });
  }

  // ---- エリアをまたいで結ぶ（バイヤーが選んだときだけ） ----
  function groupsOf(d) { var g = Object.create(null); (d.links || []).forEach(function (l) { (g[l.group] = g[l.group] || []).push(l.key); }); return Object.keys(g).map(function (k) { return g[k]; }); }
  function link(d, keys, btn) {
    var bw = C.btnWait(btn, '結んでいます…');
    C.enqueue(function () { return C.api('setLink', { dept: d.dept, year: C.year(), keys: keys, opId: C.newOpId() }); }).then(function (r) {
      bw.end(); if (!r.ok) { C.pop(btn, r.message || '結べませんでした'); return; }
      d.links = r.links; C.setLinks(d.dept, r.links); keys.forEach(function (k) { S.sel[k] = false; });
      S.sub = 'link'; draw($('#candBody'), d);
      C.pop($('#ct-link'), '結びました（計画の画面の「結んだ品を全社で見る」で、まとめて見られます）。', true);
    }, function (e) { bw.end(); C.pop(btn, e.message || '結べませんでした'); });
  }
  function lySum(cs) { var q = 0, a = 0; cs.forEach(function (c) { q += P.sum(c.ly, P.OPS_FROM, P.NM); a += c.amt; }); return { qty: q, amt: a }; }
  function drawLink(pane, d) {
    var w = C.canWrite(d.dept);
    pane.appendChild(el('p', { class: 'note', text: 'エリアが違う品は、同じ番号でも別の品のことがあります。同じ品として全社でまとめて見たいときだけ、バイヤーが結びます（外せます）。' }));
    var gs = groupsOf(d);
    var tb = el('tbody');
    gs.forEach(function (keys) {
      var cs = keys.map(function (k) { return d.byKey[k]; }).filter(Boolean);
      var ly = lySum(cs);
      tb.appendChild(el('tr', null, el('td', { class: 'stick l' }, cs.map(function (c) { return el('div', null, el('b', { text: c.name }), ' ', el('span', { class: 'tag area', text: c.area }), el('span', { class: 'hint', text: ' ' + codeOf(d, c) })); })),
        el('td', { class: 'num', text: fmt(ly.qty) }), el('td', { class: 'num', text: P.kyen(ly.amt) }),
        el('td', { class: 'l' }, w ? el('button', { type: 'button', class: 'rm', 'data-unlink': keys[0], text: '外す' }) : null)));
    });
    pane.appendChild(el('h3', { text: '結んだ品（' + gs.length + ' 組）' }));
    if (gs.length) pane.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tLinks' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', 'data-help': 'lLink', text: '品（エリア・番号）' }), el('th', null, '前年の数量', el('span', { class: 'unit', text: '全社' })), el('th', null, '前年の売上', el('span', { class: 'unit', text: '千円・全社' })), el('th', { text: '外す' }))), tb)));
    else pane.appendChild(el('p', { class: 'empty', text: 'まだ結んだ品はありません。' }));
    tb.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-unlink]'); if (!b) return;
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'もう一度押すと外す'; b._t = setTimeout(function () { b.classList.remove('armed'); b.textContent = '外す'; }, 4000); return; }
      clearTimeout(b._t); b.disabled = true;
      C.enqueue(function () { return C.api('setLink', { dept: d.dept, year: C.year(), unlink: b.getAttribute('data-unlink'), opId: C.newOpId() }); }).then(function (r) {
        d.links = r.links; C.setLinks(d.dept, r.links); draw($('#candBody'), d); C.pop($('#ct-link'), '外しました（記録に残ります）。', true);
      }, function (er) { b.disabled = false; C.pop(b, er.message); });
    });
    // 結ぶか選ぶ品: ほかのエリアに同じ名前の品（まだ結んでいない）
    var linked = Object.create(null); (d.links || []).forEach(function (l) { linked[l.key] = 1; });
    var seen = Object.create(null), sug = [];
    d.items.forEach(function (c) {
      if (c.kind !== '店内' || !c.twins || linked[c.key] || seen[c.key]) return;
      if (S.area !== '全部' && c.area !== S.area && !c.twins.some(function (k) { return d.byKey[k] && d.byKey[k].area === S.area; })) return;
      var mates = [c].concat(c.twins.map(function (k) { return d.byKey[k]; }).filter(function (x) { return x && !linked[x.key]; }));
      mates.forEach(function (x) { seen[x.key] = 1; });
      if (mates.length > 1 && hitQ(c)) sug.push(mates);
    });
    pane.appendChild(el('h3', { text: '結ぶか選ぶ品（ほかのエリアに同じ名前・' + sug.length + ' 組）' }));
    if (!sug.length) { pane.appendChild(el('p', { class: 'empty', text: 'ありません。候補の一覧で、エリアの違うインストアの品を2つ選んで「エリアをまたいで結ぶ」でも結べます。' })); return; }
    var tb2 = el('tbody');
    sug.forEach(function (ms) {
      tb2.appendChild(el('tr', null, el('td', { class: 'stick l' }, ms.map(function (c) { return el('div', null, el('b', { text: c.name }), ' ', el('span', { class: 'tag area', text: c.area }), el('span', { class: 'hint', text: ' ' + codeOf(d, c) + '・前年 ' + P.kyen(c.amt) + ' 千円' })); })),
        el('td', { class: 'l' }, w ? el('button', { type: 'button', class: 'btn sm', 'data-link': ms.map(function (c) { return c.key; }).join(','), 'data-help': 'lLink', text: '同じ品として結ぶ' }) : null)));
    });
    pane.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tLinkSug' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '品（エリア）' }), el('th', { class: 'l', text: '結ぶ' }))), tb2)));
    tb2.addEventListener('click', function (e) { var b = e.target.closest('button[data-link]'); if (b) link(d, b.getAttribute('data-link').split(','), b); });
  }

  // =================================================================== 管理: 候補の取り込み（管理者だけ・窓口も毎回確かめる）
  var UP = { files: [] };   // { key, name, size, doc, dept, year, count, instore, state: 'ok'|'bad'|'done'|'busy', msg, op }
  function adminCard(card, ctx) {
    C = ctx;
    C.clear(card);
    card.appendChild(el('h3', { text: '候補の取り込み（POS の上位単品・部門ごとのファイル）' }));
    card.appendChild(el('p', { class: 'hint', text: '候補を作る道具が書いた「候補_年度_部門.json」を置きます。何個でも重ねて置けます（同じ物は1回）。入れると、その部門の候補が入れ替わります。' }));
    var inp = el('input', { type: 'file', id: 'upCand', accept: '.json,application/json', multiple: true, hidden: true });
    var drop = el('label', { class: 'drop', id: 'upDrop', tabindex: '0', role: 'button', 'data-help': 'upFile', for: 'upCand' }, el('b', { text: 'ここにファイルを置く' }), el('span', { class: 'hint', text: '（押して選ぶこともできます）' }), inp);
    card.appendChild(drop);
    card.appendChild(el('div', { id: 'upList' }));
    var go = el('button', { type: 'button', class: 'btn pri', id: 'upGo', text: '取り込む', disabled: true });
    card.appendChild(el('div', { class: 'acts' }, go, el('button', { type: 'button', class: 'btn', id: 'upClear', text: '置いた物を片付ける', on: { click: function () { UP.files = UP.files.filter(function (f) { return f.state === 'busy'; }); drawUp(); } } })));
    card.appendChild(el('div', { id: 'upWait' }));
    var now = el('div', { id: 'upNow' }); card.appendChild(now);
    function addFiles(fl) { Promise.all(Array.prototype.map.call(fl || [], readOne)).then(drawUp); }
    inp.addEventListener('change', function () { addFiles(inp.files); inp.value = ''; });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer && e.dataTransfer.files); });
    go.addEventListener('click', function () { send(go); });
    drawUp(); drawNow(now);
  }
  /** 1つ読む（画面でも形を見る・窓口も同じく確かめる）。同じ名前・大きさは1回・同じ部門×年度は後から置いた物を使う */
  function readOne(f) {
    var key = f.name + '|' + f.size;
    if (UP.files.some(function (x) { return x.key === key && x.state !== 'bad'; })) return Promise.resolve();
    var x = { key: key, name: f.name, size: f.size, state: 'ok', msg: '' };
    UP.files.push(x);
    if (!/\.json$/i.test(f.name)) { x.state = 'bad'; x.msg = 'JSON のファイルではありません'; return Promise.resolve(); }
    if (f.size > 1400000) { x.state = 'bad'; x.msg = '大きすぎます（1.4MB まで）'; return Promise.resolve(); }
    return f.text().then(function (t) {
      var doc; try { doc = JSON.parse(t); } catch (_) { x.state = 'bad'; x.msg = 'JSON として読めません'; return; }
      if (!doc || doc.kind !== 'keikaku-candidates' || doc.v !== 1 || !Array.isArray(doc.items)) { x.state = 'bad'; x.msg = '候補のファイルではありません'; return; }
      if (C.meta().depts.every(function (d) { return d.name !== doc.dept; })) { x.state = 'bad'; x.msg = '部門の名前が違います'; return; }
      if (Number(doc.year) !== C.year()) { x.state = 'bad'; x.msg = '年度が違います（ファイル ' + doc.year + '年度・計画 ' + C.year() + '年度）'; return; }
      x.doc = doc; x.dept = doc.dept; x.year = doc.year; x.count = doc.items.length;
      x.instore = doc.items.filter(function (c) { return c.kind === '店内'; }).length;
      UP.files.forEach(function (y) { if (y !== x && y.dept === x.dept && y.year === x.year && y.state === 'ok') { y.state = 'bad'; y.msg = '同じ部門のファイルを後から置いた（後の物を使う）'; y.doc = null; } });
    }, function () { x.state = 'bad'; x.msg = '読めませんでした'; });
  }
  function drawUp() {
    var list = $('#upList'), go = $('#upGo'); if (!list) return;
    C.clear(list);
    if (!UP.files.length) { list.appendChild(el('p', { class: 'hint', text: 'まだ置いていません。' })); if (go) { go.disabled = true; go.textContent = '取り込む'; } return; }
    var tb = el('tbody');
    UP.files.forEach(function (x) {
      var st = { ok: '入れられる', bad: '入れない', done: '取り込んだ', busy: '取り込み中…' }[x.state];
      tb.appendChild(el('tr', { class: 'up-' + x.state }, el('td', { class: 'stick l', text: x.name }), el('td', { class: 'l', text: x.dept || '' }), el('td', { class: 'num', text: x.count ? String(x.count) : '' }),
        el('td', { class: 'num', text: x.instore !== undefined ? String(x.instore) : '' }), el('td', { class: 'l' }, el('b', { text: st }), x.msg ? el('span', { class: 'sub', text: x.msg }) : null)));
    });
    list.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tUp' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: 'ファイル' }), el('th', { class: 'l', text: '部門' }), el('th', { text: '品' }), el('th', { text: 'インストア' }), el('th', { class: 'l', text: 'どうなる' }))), tb)));
    var n = UP.files.filter(function (x) { return x.state === 'ok'; }).length;
    if (go) { go.disabled = !n; go.textContent = '取り込む（' + n + ' 部門）'; }
  }
  function drawNow(box) {
    C.clear(box);
    var m = C.meta(), tb = el('tbody');
    m.depts.forEach(function (d) {
      var c = m.cand && m.cand[d.name];
      tb.appendChild(el('tr', null, el('td', { class: 'stick l', text: d.name }), el('td', { class: 'num', text: c ? String(c.count) : '' }), el('td', { class: 'l', text: c ? c.base : 'まだ' }), el('td', { class: 'l', text: c ? (c.at || '').slice(0, 16) : '' })));
    });
    box.appendChild(el('h4', { text: 'いま入っている候補' }));
    box.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tCandNow' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '部門' }), el('th', { text: '品' }), el('th', { class: 'l', text: '前年の元' }), el('th', { class: 'l', text: '取り込んだ時刻' }))), tb)));
  }
  /** 1部門ずつ送る（窓口の1回の大きさに収める）。2つずつ並べて待ちを縮める（窓口は鍵の中で1つずつ書く）。同じ送りの札で、二重には入らない */
  function send(go) {
    var todo = UP.files.filter(function (x) { return x.state === 'ok'; });
    if (!todo.length) return;
    var bw = C.btnWait(go, '取り込んでいます…'); var t0 = performance.now(); var okN = 0, next = 0;
    var uw = C.waitIn($('#upWait'), '候補を取り込んでいます（' + todo.length + ' 部門）…');   // 取り込みの段の頭（行の中の札）
    function one() {
      var x = todo[next++]; if (!x) return Promise.resolve();
      x.op = x.op || C.newOpId(); x.state = 'busy'; drawUp();
      return C.api('importCandidates', { file: x.doc, opId: x.op }).then(function (r) {
        x.state = 'done'; okN++; x.msg = r.count + ' 品（インストア ' + r.instore + '・確かめて ' + r.check + '）' + (r.autoCat ? '・計画の ' + r.autoCat + ' 行に分類を入れた' : '');
        delete S.data[x.dept];
      }, function (e) { x.state = 'bad'; x.msg = e.message || '入れられませんでした'; }).then(function () { drawUp(); return one(); });
    }
    var chain = Promise.all([one(), one()]);
    chain.then(function () {
      bw.end(); uw.end(); drawUp(); C.perf('candImport', performance.now() - t0);
      return C.reload().then(function () { var now = $('#upNow'); if (now) drawNow(now); C.pop($('#upGo'), okN + ' 部門を取り込みました。', true); });
    }).catch(function (e) { bw.end(); uw.end(); C.pop(go, e.message || '取り込めませんでした'); });
  }
  function go(sub) { if (sub) S.sub = sub; }
  function forget() { S.data = Object.create(null); S.keys = Object.create(null); }
  root.KeikakuCand = { render: render, adminCard: adminCard, go: go, forget: forget, _S: S };
})(typeof self !== 'undefined' ? self : this);
