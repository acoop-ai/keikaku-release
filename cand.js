// 候補（POS の上位単品）の画面と、管理の「候補の取り込み」。KeikakuCand.render(host, ctx)・KeikakuCand.adminCard(card, ctx)
//   候補＝前年の POS の売上の順（よく売れた＝続ける、ではない）。足すと計画の出発点になる。
//   インストアの品はエリアごとに1つの番号にそろえる。ずれている店を名指しで出し、バイヤーが選ぶ（だれ・いつが残る・選び直せる）。
//   エリアをまたいで同じ品にするのは、バイヤーが結んだときだけ。店の名前は、ログインの内側（窓口が渡した物）だけで使う。
//   エリアで中身が違う品（0.2.5）: 窓口が足した組の行（全社の合算）に、推奨と根拠・エリアの見比べ・合算にする／分ける／元に戻す（この画面のまま決める）。
//   画面に入れる字は、すべて textContent・value で入れる。
(function (root) {
  'use strict';
  var P = root.PlanCore, SN = root.SearchNorm || null;
  var C = null;                                         // ctx（room.js から）
  var S = { dept: '', sub: 'list', area: '全部', only: 'all', sel: Object.create(null), withLy: true, misAll: false, data: Object.create(null), loading: Object.create(null), keys: Object.create(null), pairOf: Object.create(null) };
  var SUBS = [['list', '候補'], ['mis', 'ずれている店'], ['fix', '直してほしい店の一覧']];
  var PICKS = [['fix', '店に直してもらう'], ['same', '同じ品として扱う'], ['other', '別の品'], ['', 'まだ']];
  var ST_LABEL = { ok: '合っている', code: '番号が違う', clash: '同じ番号で名前が違う' };

  function el() { return C.el.apply(null, arguments); }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function fmt(n) { return P.fmt(n || 0); }

  // ---------------- データ ----------------
  function depts() { return C.deptNames().filter(function (d) { return C.meta().cand && C.meta().cand[d]; }); }
  /** 見る部門。サイドの部門はその部門（候補が無くても、ほかの部門を出さない）。全部門は、部門の一覧の中で押した部門・押す前は ''＝部門の一覧（0.2.8） */
  function curDept() {
    var d = C.dept();
    if (d !== '全部門') return d;
    return S.dept && C.deptNames().indexOf(S.dept) >= 0 ? S.dept : '';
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
    d.byKey = Object.create(null); d.items.forEach(function (c) { d.byKey[c.key] = c; if (c.pair) c.members.forEach(function (k) { S.pairOf[k] = c.key; }); });   // 組の品 → 組の鍵
    return d;
  }
  /** 'yyyy-MM-dd…' → '1月1日' */
  function md(s) { var p = String(s || '').slice(0, 10).split('-'); return p.length === 3 ? Number(p[1]) + '月' + Number(p[2]) + '日' : ''; }
  /** 自動の取り込み（HQ の PC → ドライブ → 窓口）の様子 */
  function auto() { return (C.meta() && C.meta().candAuto) || { on: false }; }
  function emptyText(per) {
    var a = auto();
    return '前年の POS のデータはあります。' + (C.me().admin ? '取り込むと出ます。' : '管理者が取り込むと出ます。') + (a.on && a.next ? '次に入るのは ' + md(a.next) + '。' : '') + (per || '');
  }
  /** 店のエリア（全社の1行の品は、店ごとのエリアで見る） */
  function storeArea(d, no) { var s2 = d.store[no]; return s2 ? s2.area : ''; }
  function rowArea(d, c, no) { return c.area === P.AREA_ALL ? storeArea(d, no) : c.area; }
  /** 原価の無い品（原価を入れる部門＝惣菜・ベーカリー） */
  function noCost(c) { return c.cost === null || c.cost === undefined; }
  function costDept(d) { return P.COST_DEPTS.indexOf(d) >= 0; }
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
  function storesByArea(d, list) {
    var by = Object.create(null);
    list.forEach(function (x) { x.rows.forEach(function (r) { if (r.pick) return; var a = rowArea(d, x.c, r.e.s); var m = by[a] || (by[a] = Object.create(null)); m[r.e.s] = (m[r.e.s] || 0) + 1; }); });
    return by;
  }
  /** 計画に入っているか。組の品は、組の合算の行が入っていても入っている。組は、合算の行かエリアの行が入っていれば入っている */
  function inPlan(c) {
    var pk = S.pairOf[c.key];
    return C.items().some(function (it) { return it.src === c.key || (pk && it.src === pk) || (c.pair && c.members.indexOf(it.src) >= 0) || (c.kind === 'JAN' && (it.area || P.AREA_ALL) === P.AREA_ALL && it.jan === c.code); });
  }
  /** 組の計画の形: sum＝合算の行・split＝エリアの行・''＝計画にない（rows＝その行） */
  function pairNow(c) {
    var rows = C.items().filter(function (it) { return it.src === c.key || c.members.indexOf(it.src) >= 0; });
    return { rows: rows, mode: rows.some(function (it) { return it.src === c.key; }) ? 'sum' : rows.length ? 'split' : '' };
  }
  function planText(c) {
    if (c.pair) { var m = pairNow(c).mode; return m === 'sum' ? '合算で入っている' : m === 'split' ? 'エリアごとに入っている' : ''; }
    var pk = S.pairOf[c.key];
    if (pk && C.items().some(function (it) { return it.src === pk; })) return '全社の合算で入っている';
    return inPlan(c) ? '入っている' : '';
  }
  /** 探される字: 品名と、全社の1行はエリアの元の名前も（( ) を外した名前でも、元の名前でも当たる・0.2.2） */
  function candText(c) { return [c.name].concat(c.byArea ? c.byArea.map(function (p) { return p.name; }) : []).join(' '); }
  function hitQ(c) {
    var q = (C.q() || '').trim(); if (!q) return true;
    if (/^\d{3,}$/.test(q) && (c.code.indexOf(q) >= 0 || (c.byArea || []).some(function (p) { return p.code.indexOf(q) >= 0; }))) return true;
    if (!SN) return P.nfkc(candText(c)).toLowerCase().indexOf(P.nfkc(q).toLowerCase()) >= 0;
    var k = S.keys[c.key] || (S.keys[c.key] = SN.key(candText(c)));
    return SN.hit(k, SN.terms(q));
  }
  /** エリアのチップで出す形（出さない品は null）。エリアの名前のチップでは、全社の1行はそのエリアの分（元の名前・番号・数）で出す（0.2.2） */
  function inArea(c) {
    if (S.area === '全部') return c;
    if (c.pair && S.area !== P.AREA_ALL) return null;                 // エリアのチップでは、組の品（エリアの行）だけ出す
    if (S.area === P.AREA_ALL) return c.area === P.AREA_ALL || c.kind === 'JAN' ? c : null;
    if (c.area === S.area) return c;
    var p = c.area === P.AREA_ALL && c.byArea ? c.byArea.filter(function (x) { return x.a === S.area; })[0] : null;
    return p ? Object.assign({}, c, { name: p.name, code: p.code, qty: p.qty, amt: p.amt, stores: p.stores, ly: p.ly, price: p.qty > 0 ? Math.round(p.amt / p.qty) : c.price, part: S.area, nameDiff: false }) : null;
  }
  function namesText(c) { return c.byArea.map(function (p) { return p.a + ': ' + p.name + '（' + p.code + '）'; }).join('／'); }
  /** 確かめて: 分類が分かれる・寄せた品。組は「合算か分けるか」をまだ選んでいない間 */
  function check(c) { if (c.pair) return !c.last || !!c.last.undone; return !c.sure || !!(c.why && c.why.length); }

  // ---------------- 画面 ----------------
  function render(host, ctx) {
    C = ctx;
    var tok = C.token();
    var list = depts();
    host.appendChild(el('div', { class: 'tools' }, el('h2', { text: '1. 候補（POS の上位単品）' }), el('span', { class: 'hint', id: 'candHint', text: '' }), el('span', { class: 'sp' }),
      list.length ? el('button', { type: 'button', class: 'btn', id: 'candReload', text: '読み直す', on: { click: reloadNow } }) : null));
    if (!list.length) {
      var eb = el('div', { class: 'candempty' }); host.appendChild(eb);
      emptyCard(eb, 'まだ候補が入っていません', emptyText(C.me().admin ? '' : '計画は「2. 計画を書く」で手でも書けます。'));
      C.done(); return;
    }
    var dept = curDept();
    if (C.dept() === '全部門') {
      host.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '候補の部門' }, el('span', { class: 'hint', text: '部門' }), ['全部門'].concat(list).map(function (d) {
        var on = d === (dept || '全部門');
        return el('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-cdept': d, text: d, on: { click: function () { S.dept = d === '全部門' ? '' : d; C.rerender(); } } });
      })));
    }
    host.appendChild(el('p', { class: 'caution', text: '前年に売れた順です。よく売れた＝続ける、ではありません（特売・数量限定の品も入ります）。続けるかはバイヤーが決めます。' }));
    var body = el('div', { id: 'candBody' }); host.appendChild(body);
    if (!dept) { drawAll(body); C.done(); return; }                 // 全部門＝部門の一覧（読み込みなし）
    if (list.indexOf(dept) < 0) {                                   // この部門は候補がまだ（ほかの部門の候補を出さない）
      var hint0 = $('#candHint'); if (hint0) hint0.textContent = dept;
      emptyCard(body, 'この部門の候補はまだ入っていません', emptyText()); C.done(); return;
    }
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
    host.appendChild(el('div', { class: 'stage' }, el('h3', { text: title }), el('p', { class: 'note', text: text }), el('button', { type: 'button', class: 'btn pri', text: label, on: { click: function () { C.jump(to); } } })));
  }
  /** 読み直す: 部門の候補はその部門を、部門の一覧は候補の数・取り込んだ日を（開くときに読み直す） */
  function reloadNow() {
    var d = curDept(), b = $('#candReload');
    S.keys = Object.create(null);
    var p = d && depts().indexOf(d) >= 0 ? load(d, true) : (S.data = Object.create(null), C.reload());
    p.then(function () { C.rerender(); }, function (e) { C.pop(b, e.message); });
  }
  /** 全部門＝部門の一覧（部門ごとに1行・押すとその部門の候補・0.2.8）。候補の順位は部門の中の順なので、部門をまたいで1つに並べない。読み込みなし（数は計画と一緒に来ている） */
  function drawAll(body) {
    var m = C.meta().cand || {}, a = auto(), names = C.deptNames();
    var hint = $('#candHint'); if (hint) hint.textContent = '全部門・' + names.length + ' 部門' + (a.on && a.next ? '・次に入るのは ' + md(a.next) : '');
    var tb = el('tbody');
    names.forEach(function (n) {
      var x = m[n], col = P.DEPT_COLORS[n];
      var inP = C.items().filter(function (it) { return it.dept === n && it.src; }).length;
      function open() { S.dept = n; C.rerender(); }
      var td0 = el('td', { class: 'stick l' }, el('button', { type: 'button', class: 'dgo', 'data-dept': n, text: n, on: { click: function (e) { e.stopPropagation(); open(); } } }));
      if (col) td0.style.borderLeft = '5px solid ' + col.accent;
      tb.appendChild(el('tr', { class: x ? 'has' : 'none', on: { click: open } }, td0,
        el('td', { class: 'num', text: x ? fmt(x.count) + ' 品' : 'まだ' }),
        el('td', { class: 'num', text: x ? fmt(inP) + ' 品' : '' }),
        el('td', { class: 'l', text: x ? x.base : '' }),
        el('td', { class: 'l', text: x && x.at ? md(x.at) : '' })));
    });
    body.appendChild(el('p', { class: 'hint', text: '部門を押すと、その部門の候補が開きます。' }));
    body.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tCandAll' }, el('thead', null, el('tr', null,
      el('th', { class: 'stick l', text: '部門' }), el('th', { text: '候補' }), el('th', { text: '計画に入った', title: '候補から計画に足した品' }), el('th', { class: 'l', text: '前年' }), el('th', { class: 'l', text: '取り込んだ日' }))), tb)));
  }
  function draw(body, d) {
    C.clear(body);
    if (!d.meta) { emptyCard(body, 'この部門の候補はまだ入っていません', emptyText()); return; }
    var sm = summary(d);
    var nCheck = d.items.filter(check).length;
    var a = auto();
    var nItem = d.items.filter(function (c) { return !c.pair; }).length;   // 品の数は全社の合算の行（組）を数えない＝部門の一覧の「候補」と同じ数（0.2.8）
    var hint = $('#candHint'); if (hint) hint.textContent = d.dept + '・前年 ' + d.meta.base + '・' + nItem + ' 品' + (a.on && a.next ? '・次に入るのは ' + md(a.next) : '');
    var os = storesByArea(d, sm.open);
    var nOpen = Object.keys(os).reduce(function (s, a) { return s + Object.keys(os[a]).length; }, 0);
    var counts = { list: nItem + ' 品', mis: nOpen + ' 店', fix: sm.fix.length + ' 件' };
    if (S.sub === 'link') S.sub = 'list';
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
        return el('button', { type: 'button', class: 'chip' + (a === S.area ? ' on' : ''), 'aria-pressed': String(a === S.area), 'data-area': a, text: a, on: { click: function () { S.area = a; draw(body, d); } } });
      })));
    }
    var pane = el('div', { id: 'candPane' }); body.appendChild(pane);
    if (S.sub === 'mis') drawMis(pane, d, sm, os);
    else if (S.sub === 'fix') drawFix(pane, d, sm);
    else drawList(pane, d, nCheck);
  }

  // ---- 候補の一覧（選んで計画へ足す） ----
  function drawList(pane, d, nCheck) {
    var cls = Object.create(null); d.meta.classes.forEach(function (k) { cls[k.code] = k.name; });
    var w = C.canWrite(d.dept);
    var sz = costDept(d.dept), nNo = sz ? d.items.filter(function (c) { return !c.pair && noCost(c); }).length : 0;
    var pairs = d.items.filter(function (c) { return c.pair; }), nOpen = pairs.filter(check).length;
    if ((S.only === 'nocost' && !sz) || (S.only === 'pair' && !pairs.length)) S.only = 'all';
    var onlys = [['all', '全部'], ['check', '確かめて ' + nCheck], ['out', '計画にない品']];
    if (pairs.length) onlys.push(['pair', 'エリアで中身が違う ' + pairs.length + ' 組']);
    if (sz) onlys.push(['nocost', '原価の無い品 ' + nNo + ' 品']);
    pane.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '出す品' }, el('span', { class: 'hint', text: '出す品' }), onlys.map(function (x) {
      return el('button', { type: 'button', class: 'chip' + (S.only === x[0] ? ' on' : '') + ((x[0] === 'check' && nCheck) || (x[0] === 'nocost' && nNo) || (x[0] === 'pair' && nOpen) ? ' warn' : ''), 'aria-pressed': String(S.only === x[0]), 'data-only': x[0], 'data-help': x[0] === 'nocost' ? 'cCost' : x[0] === 'pair' ? 'cPair' : null, text: x[1], on: { click: function () { S.only = x[0]; draw($('#candBody'), d); } } });
    })));
    var list = [];
    d.items.forEach(function (c0) {
      var c = !hitQ(c0) ? null : S.only === 'pair' ? (c0.pair ? c0 : null) : inArea(c0);   // エリアで中身が違う: 組の行だけ（エリアのチップによらず）
      if (c && (S.only !== 'check' || check(c)) && (S.only !== 'out' || !inPlan(c)) && (S.only !== 'nocost' || (!c.pair && noCost(c)))) list.push(c);
    });
    if (S.area !== '全部' && S.area !== P.AREA_ALL) list.sort(function (a, b) { return (b.amt - a.amt) || (a.rank - b.rank); });   // エリアの売上の順（全社の1行はそのエリアの分で）
    var bar = el('div', { class: 'acts candbar' });
    var addB = el('button', { type: 'button', class: 'btn pri', id: 'cAdd', 'data-help': 'cAdd', disabled: true, text: '選んだ品を計画に足す（0 品）' });
    var ly = el('input', { type: 'checkbox', id: 'cWithLy' }); ly.checked = S.withLy;
    if (w) { bar.appendChild(addB); bar.appendChild(el('label', { class: 'ck', 'data-help': 'cWithLy' }, ly, ' 前年の数量を月に入れる（1〜3月も・あとで直す）')); }
    else bar.appendChild(el('span', { class: 'hint', text: '見るだけ（足すのは本部のアカウント）' }));
    bar.appendChild(el('span', { class: 'hint', id: 'candCount', text: list.length + ' 品' + (C.q() ? '（「' + C.q() + '」で探した）' : '') }));
    pane.appendChild(bar);
    var tb = el('tbody'), ncol = sz ? 11 : 10;
    var head = el('tr', { class: 'hd' },
      el('th', { class: 'stick l', 'data-help': 'name' }, w ? el('input', { type: 'checkbox', id: 'cAll', 'aria-label': '出ている品を全部選ぶ' }) : null, w ? ' 品名' : '品名', el('span', { class: 'unit', text: '確かめて＝中を見る' })),   // 選ぶ印は品名の列の中（左の列を送っても残す）
      el('th', { 'data-help': 'cRank', text: '順位' }),
      el('th', { class: 'l', 'data-help': 'cKind', text: 'エリア' }), el('th', { class: 'l', 'data-help': 'cCode', text: '番号' }), el('th', { class: 'l', 'data-help': 'cat', text: '分類' }),
      el('th', { 'data-help': 'price' }, '平均売価', el('span', { class: 'unit', text: '円' })), el('th', { 'data-help': 'cLy' }, '前年の数量', el('span', { class: 'unit', text: '4月〜翌3月' })),
      el('th', { 'data-help': 'cLy' }, '前年の売上', el('span', { class: 'unit', text: '千円' })), sz ? el('th', { class: 'l', 'data-help': 'cCost' }, '原価', el('span', { class: 'unit', text: '円・値入率・元' })) : null, el('th', { 'data-help': 'cStores', text: '店' }), el('th', { class: 'l', text: '計画' }));
    list.forEach(function (c) {
      var inP = inPlan(c);
      var pick = w && !c.pair;                                         // 組は選ばない（下の「合算にする／分ける」で決める）
      var nm = el('td', { class: 'stick l nm' }, pick ? el('input', { type: 'checkbox', class: 'csel', 'aria-label': c.name + ' を選ぶ' }) : null, pick ? ' ' : null, el('b', { text: c.name }));
      if (c.pair) nm.appendChild(el('span', { class: 'tag pairtag', 'data-help': 'pairDiff', text: 'エリアで中身が違う' }));
      else if (c.nameDiff && c.byArea) nm.appendChild(el('button', { type: 'button', class: 'tag namediff', 'data-help': 'nameDiff', 'data-names': namesText(c), 'aria-expanded': 'false', 'aria-label': c.name + ' エリアで名前が違う（押すとエリアごとの元の名前）', text: 'エリアで名前が違う' }));
      if (check(c)) nm.appendChild(el('span', { class: 'badge chk', 'data-help': 'cCheck', text: '確かめて' }));
      if (c.why && c.why.length) nm.appendChild(el('span', { class: 'sub', text: c.why.join('・') }));
      tb.appendChild(el('tr', { 'data-key': c.key, class: ((inP ? 'inplan' : '') + (c.pair ? ' pairrow' : '')).trim() || null },
        nm, el('td', { class: 'num', text: String(c.rank) }),
        el('td', { class: 'l' }, c.kind === 'JAN' ? '全社' : c.area, c.part ? el('span', { class: 'tag split', 'data-help': 'split', text: c.part + 'の分' }) : null),
        el('td', { class: 'l code' }, c.kind === 'JAN' ? c.code : codeOf(d, c), c.kind === '店内' && c.codeGuess && !d.code[c.key] ? el('span', { class: 'tag', text: '見立て' }) : null),
        el('td', { class: 'l' }, cls[c.cat] ? c.cat + ' ' + cls[c.cat] : c.cat, c.sure ? null : el('span', { class: 'badge chk', text: '分かれる' })),
        el('td', { class: 'num', text: fmt(c.price) }), el('td', { class: 'num', text: fmt(P.sum(c.ly, P.OPS_FROM, P.NM)) }), el('td', { class: 'num', text: P.kyen(c.amt) }),
        sz ? costCell(c) : null, el('td', { class: 'num', text: String(c.stores) }), el('td', { class: 'l in', text: planText(c) })));
      if (c.pair) tb.appendChild(el('tr', { class: 'pairbox', 'data-key': c.key }, el('td', { class: 'l', colspan: String(ncol) }, pairBox(d, c, w))));
    });
    pane.appendChild(el('div', { class: 'tbl-wrap', id: 'candWrap' }, el('table', { class: 'g', id: 'tCand' }, el('thead', null, head), tb)));
    if (!list.length) pane.appendChild(el('p', { class: 'empty', text: '当てはまる品がありません。' }));
    function selKeys() { return Object.keys(S.sel).filter(function (k) { return S.sel[k] && d.byKey[k]; }); }
    function sync() {
      var ks = selKeys();
      var addable = ks.filter(function (k) { return !inPlan(d.byKey[k]); });
      addB.textContent = '選んだ品を計画に足す（' + addable.length + ' 品）'; addB.disabled = !addable.length;
    }
    $$('input.csel', tb).forEach(function (cb) { cb.checked = !!S.sel[cb.closest('tr').getAttribute('data-key')]; });
    tb.addEventListener('change', function (e) { var cb = e.target; if (!cb.classList.contains('csel')) return; S.sel[cb.closest('tr').getAttribute('data-key')] = cb.checked; sync(); });
    tb.addEventListener('click', function (e) {                // エリアで名前が違う: 押すと、品名のすぐ下にエリアごとの元の名前
      var pb = e.target.closest('button[data-pmode]'); if (pb && !pb.disabled) { decide(d, d.byKey[pb.closest('tr').getAttribute('data-key')], pb.getAttribute('data-pmode'), pb); return; }
      var b = e.target.closest('button.namediff'); if (!b) return;
      var td = b.closest('td'), box = td.querySelector('.names'), c = d.byKey[b.closest('tr').getAttribute('data-key')];
      if (box) { box.remove(); b.setAttribute('aria-expanded', 'false'); return; }
      if (!c || !c.byArea) return;
      td.appendChild(el('span', { class: 'names' }, c.byArea.map(function (p) { return el('span', null, el('span', { class: 'tag area', text: p.a }), p.name, el('span', { class: 'hint', text: '　' + p.code })); })));
      b.setAttribute('aria-expanded', 'true');
    });
    var all = $('#cAll'); if (all) all.addEventListener('change', function () { $$('input.csel', tb).forEach(function (cb) { cb.checked = all.checked; S.sel[cb.closest('tr').getAttribute('data-key')] = all.checked; }); sync(); });
    ly.addEventListener('change', function () { S.withLy = ly.checked; });
    addB.addEventListener('click', function () {
      var keys = selKeys().filter(function (k) { return !inPlan(d.byKey[k]); }); if (!keys.length) return;
      var op = C.newOpId(), withLy = S.withLy;
      (function send() {                                         // 鍵で断られたら、同じ送りの札でもう一度（二重には入らない）
      addB.disabled = true; var t0 = performance.now();
      C.enqueue(function () { return C.api('addFromCandidates', { dept: d.dept, year: C.year(), keys: keys, withLy: withLy, opId: op }); }, { wait: '選んだ ' + keys.length + ' 品を計画に足しています…' }).then(function (r) {
        if (!r.ok) { sync(); C.pop(addB, r.message || '足せませんでした'); return; }
        C.setItems(r.items); C.perf('candAdd', performance.now() - t0);
        Object.keys(S.sel).forEach(function (k) { S.sel[k] = false; });
        draw($('#candBody'), d);
        C.pop($('#cAdd'), '計画に ' + r.added + ' 品を足しました' + (r.skipped.length ? '（足さなかった ' + r.skipped.length + ' 品: ' + r.skipped.map(function (x) { return x.why; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join('・') + '）' : '') + '。「2. 計画を書く」で月の数量を直します。', true);
      }, function (e) { sync(); if (!C.writeErr(e, '足せませんでした', send)) C.pop(addB, e.message || '足せませんでした'); });
      })();
    });
    sync();
  }

  // ---- エリアで中身が違う品の組: 推奨と根拠（先に）・エリアの見比べ・合算にする／分ける／元に戻す（この画面のまま・押すと計画の行が替わる） ----
  var MODE_LABEL = { sum: '合算', split: '分ける' };
  function pairBox(d, c, w) {
    var j = c.pair, now = pairNow(c).mode, last = c.last;
    var box = el('div', { class: 'pbox', 'data-help': 'cPair' });
    box.appendChild(el('div', { class: 'prec' }, el('b', { class: 'rec-' + j.rec, text: '推奨: ' + (j.rec === 'sum' ? '合算でよい' : '分ける') + '（確からしさ ' + j.sure + '）' }), el('span', { class: 'why', text: j.why })));
    var ms = c.members.map(function (k) { return d.byKey[k]; }).filter(Boolean);
    var amt = ms.reduce(function (t, m) { return t + m.amt; }, 0);
    var diff = function (f) { return ms.some(function (m) { return String(f(m)) !== String(f(ms[0])); }); };
    var dc = diff(function (m) { return m.code; }), dp = diff(function (m) { return m.price; }), dk = diff(function (m) { return m.cost; });
    // 見比べ（表の中の表にしない＝候補の表の行の数え方を変えない）: 縦に並べたエリア・違う所に印
    var cmp = el('div', { class: 'pcmp', role: 'table', 'aria-label': c.name + ' のエリアの見比べ' });
    var cell = function (cls, v, h) { return el('span', { class: cls, role: h ? 'columnheader' : 'cell' }, v); };
    cmp.appendChild(el('div', { class: 'pr ph', role: 'row' }, cell('l', 'エリア', 1), cell('l', '元の名前', 1), cell('l', '番号', 1), cell('n', '平均売価（円）', 1), cell('n', '原価（円）', 1), cell('n', '前年の数量（4月〜翌3月）', 1), cell('n', '前年の売上（千円）', 1), cell('n', '売上の割合', 1)));
    ms.forEach(function (m) {
      cmp.appendChild(el('div', { class: 'pr', role: 'row' }, cell('l', el('span', { class: 'tag area', text: m.area })), cell('l df', m.name), cell('l code' + (dc ? ' df' : ''), m.code), cell('n' + (dp ? ' df' : ''), fmt(m.price)),
        cell('n' + (dk ? ' df' : ''), noCost(m) ? '原価なし' : fmt(m.cost)), cell('n', fmt(P.sum(m.ly, P.OPS_FROM, P.NM))), cell('n', P.kyen(m.amt)), cell('n', amt > 0 ? Math.round(m.amt / amt * 100) + '%' : '')));
    });
    box.appendChild(cmp);
    var state = el('div', { class: 'pstate' }, el('b', { text: 'いま: ' + (now === 'sum' ? '計画に合算（全社の1行）で入っている' : now === 'split' ? '計画にエリアごとの行で入っている' : '計画にない（選ぶと、その形で計画に足す）') }),
      el('span', { class: 'hint', text: last ? '　選んだ ' + last.at.slice(5, 16) + '（' + MODE_LABEL[last.mode] + (last.by ? '・' + last.by : '') + '）' + (last.undone ? '・元に戻した' : '') : '　まだ選んでいない' }));
    box.appendChild(state);
    if (!w) { box.appendChild(el('p', { class: 'hint', text: '見るだけ（選ぶのは本部のアカウント）' })); return box; }
    var bt = function (mode, text, on) { return el('button', { type: 'button', class: 'btn' + (j.rec === mode ? ' pri' : ''), 'data-pmode': mode, 'aria-pressed': String(now === mode), disabled: on ? null : true, text: text }); };
    box.appendChild(el('div', { class: 'pbtns acts' }, bt('sum', '合算にする（全社の1行）', now !== 'sum'), bt('split', '分ける（エリアごとの行）', now !== 'split'),
      el('button', { type: 'button', class: 'btn', 'data-pmode': 'undo', disabled: last && !last.undone ? null : true, text: '元に戻す' }),
      el('span', { class: 'hint', text: '押すと計画の行が替わる（元に戻せる）。合算でも、エリアのチップでは元の名前と番号で出る。' })));
    return box;
  }
  var DOING = { sum: 'を合算にしています…', split: 'をエリアごとの行に分けています…', undo: 'を元に戻しています…' };
  function decide(d, c, mode, b) {
    if (!c || !c.pair) return;
    var vers = {}; pairNow(c).rows.forEach(function (it) { vers[it.id] = it.ver; });
    var op = C.newOpId(), t0 = performance.now();
    (function send() {
      C.enqueue(function () { return C.api('setPair', { dept: d.dept, year: C.year(), key: c.key, mode: mode, vers: vers, withLy: S.withLy, opId: op }); }, { wait: c.name + DOING[mode] }).then(function (r) {
        if (r.items) C.setItems(r.items);
        if ('last' in r) c.last = r.last;
        C.perf('pair', performance.now() - t0);
        draw($('#candBody'), d);
        var at = $('#tCand tr.pairbox[data-key="' + c.key + '"] .pbtns') || $('#tCand tr.pairbox[data-key="' + c.key + '"] .pstate') || $('#candHint');
        var skip = r.skipped && r.skipped.length ? '（同じ品の行がもうあるので足さなかった: ' + r.skipped.join('・') + '）' : '';
        if (r.ok && r.same) C.pop(at, 'もう' + (mode === 'sum' ? '合算' : 'エリアごとの行') + 'で入っています。', true);
        else if (r.ok) C.pop(at, (mode === 'sum' ? '合算にしました（計画は全社の1行「' + c.name + '」・エリアのチップでは元の名前と番号で分かれて出ます）' : mode === 'split' ? 'エリアごとの行に分けました（月の数は前年のエリアの割合で分けた）' : '元に戻しました（選ぶ前の形）') + skip + '。', true);
        else C.pop(at, r.message || '選べませんでした');
      }, function (e) { if (!C.writeErr(e, '選べませんでした', send)) C.pop(b, e.message || '選べませんでした'); });
    })();
  }
  /** 原価の欄: 原価・値入率・元（番号表・デリカプランナー・POS）。無ければ「原価なし」 */
  function costCell(c) {
    if (noCost(c)) return el('td', { class: 'l nocost', text: '原価なし' });
    var rate = c.price ? Math.round((c.price - c.cost) / c.price * 100) : null;
    return el('td', { class: 'l cost' }, el('b', { text: fmt(c.cost) }), rate === null ? null : el('span', { class: 'hint', text: '　値入 ' + rate + '%' }), el('span', { class: 'tag', text: c.costSrc || '' }));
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
    box.appendChild(el('div', { class: 'why', text: 'もしかして、直す必要があるかもしれない店です。候補の数は、番号も名前も同じ物だけを1品として数えています。' }));
  }
  function drawMis(pane, d, sm, os) {
    var head = el('div', { class: 'alert', id: 'misHead', role: 'status' }); misHead(head, d, os); pane.appendChild(head);
    var w = C.canWrite(d.dept);
    pane.appendChild(el('div', { class: 'chips', role: 'group', 'aria-label': '出す品' },
      el('button', { type: 'button', class: 'chip' + (!S.misAll ? ' on' : ''), 'aria-pressed': String(!S.misAll), text: 'まだ選んでいない ' + sm.open.length + ' 品', on: { click: function () { S.misAll = false; draw($('#candBody'), d); } } }),
      el('button', { type: 'button', class: 'chip' + (S.misAll ? ' on' : ''), 'aria-pressed': String(S.misAll), text: '全部 ' + sm.all.length + ' 品', on: { click: function () { S.misAll = true; draw($('#candBody'), d); } } }),
      el('span', { class: 'hint', text: w ? '店ごとに選ぶと、すぐ保存（だれ・いつが残る・選び直せる）' : '見るだけ' })));
    var list = (S.misAll ? sm.all : sm.open).filter(function (x) { return (S.area === '全部' || x.c.area === S.area || (x.c.area === P.AREA_ALL && x.rows.some(function (r) { return storeArea(d, r.e.s) === S.area; }))) && hitQ(x.c); });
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
        el('span', { class: 'sp' }), el('label', { class: 'hint' }, c.area === P.AREA_ALL ? '正しい番号（全社） ' : 'このエリアの正しい番号 ', sel), picked ? el('span', { class: 'hint', text: '（選んだ ' + whenText(picked) + '）' }) : el('span', { class: 'tag', text: '見立て' })));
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
    var sm = summary(d), os = storesByArea(d, sm.open);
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
      rows.push({ s: x.r.e.s, store: storeName(d, x.r.e.s), area: rowArea(d, x.c, x.r.e.s), name: x.c.name, code: codeOf(d, x.c), scode: x.r.e.code, sname: x.r.e.name, st: ST_LABEL[x.r.st], at: (x.r.at || '').slice(0, 16), amt: x.r.e.amt });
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

  // =================================================================== 管理: 候補の取り込み（管理者だけ・窓口も毎回確かめる）
  var UP = { files: [] };   // { key, name, size, doc, dept, year, count, instore, made, tool, state: 'ok'|'old'|'bad'|'done'|'busy', msg, op }
  /** 候補を作った日時と台本の字（窓口の「古い候補です」と同じ形） */
  function madeText(made, tool) { return String(made || '').slice(0, 16) + ' に作った候補' + (tool ? '・台本 ' + tool : ''); }
  function oldText(cur, x) { return '古い候補です（いま入っているのは ' + madeText(cur.made, cur.tool) + '。このファイルは ' + madeText(x.made, x.tool) + '）。'; }
  var OLD_HOW = '入れるなら「古い候補も入れる」を押します。';
  function adminCard(card, ctx) {
    C = ctx;
    C.clear(card);
    var autoBox = el('div', { id: 'candAuto' }); card.appendChild(autoBox); drawAuto(autoBox);
    card.appendChild(el('h3', { text: '候補の取り込み（手で入れ直すとき）' }));
    card.appendChild(el('p', { class: 'hint', text: '候補を作る道具が書いた「候補_部門.json」（年度つきの名前も可）を置きます。何個でも重ねて置けます（同じ物は1回）。入れると、その部門の候補が入れ替わります。' }));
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
  /** 自動の取り込み（本部の PC → ドライブ → 窓口）の様子・今すぐ読む（管理者だけ・窓口も毎回確かめる） */
  function drawAuto(box) {
    C.clear(box);
    var a = auto();
    box.appendChild(el('h3', { text: '候補の自動取り込み' }));
    if (!a.on) { box.appendChild(el('p', { class: 'hint', text: '候補のフォルダが決まっていないので、自動では読みません。決め方は利用ガイドの「管理」（それまでは、下の「候補の取り込み」で入れます）。' })); return; }
    box.appendChild(el('p', { class: 'hint' }, '本部の PC が毎月1日に作ってドライブへ置き、窓口が自動で読みます。最後に読んだ ', el('b', { text: a.last ? a.last.slice(5, 16) : 'まだ' }), '・次に入るのは ', el('b', { text: a.next ? md(a.next) : '' })));
    if (a.stop) box.appendChild(el('p', { class: 'bad', id: 'autoStop', text: '自動の読み込みが止まっています。まず「今すぐ読む」を押します。次の日も止まっていたら、利用ガイドの「管理」の直し方へ。' }));
    var res = a.result || [];
    if (res.length) {
      var tb = el('tbody');
      res.forEach(function (x) { tb.appendChild(el('tr', { class: x.ok ? null : x.same || x.none ? null : 'up-bad' }, el('td', { class: 'stick l', text: x.dept }), el('td', { class: 'l', text: x.ok ? '入れた（' + x.count + ' 品）' : x.same ? '同じ（読まない）' : x.none ? 'ファイルが無い' : '入れない' }), el('td', { class: 'l', text: x.message || '' }))); });
      box.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tAuto' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '部門' }), el('th', { class: 'l', text: '最後に読んだ結果' }), el('th', { class: 'l', text: 'わけ' }))), tb)));
    }
    var nowB = el('button', { type: 'button', class: 'btn', id: 'autoNow', text: '今すぐ読む' });
    box.appendChild(el('div', { class: 'acts' }, nowB, el('span', { class: 'hint', text: '新しくなった部門だけ入れ直します（同じファイルは読みません）。' })));
    nowB.addEventListener('click', function () {
      var bw = C.btnWait(nowB, '読んでいます…'), t0 = performance.now();
      C.api('pullCandidatesNow', {}).then(function (r) {
        bw.end(); C.perf('candPull', performance.now() - t0);
        var n = (r.results || []).filter(function (x) { return x.ok; }).length;
        (r.results || []).forEach(function (x) { if (x.ok) delete S.data[x.dept]; });
        return C.reload().then(function () { drawAuto(box); var now = $('#upNow'); if (now) drawNow(now); C.pop($('#autoNow'), r.ok ? (n ? n + ' 部門を入れ直しました。' : '新しいファイルはありませんでした。') : (r.message || '読めませんでした。'), r.ok); });
      }, function (e) { bw.end(); C.pop(nowB, e.message || '読めませんでした'); });
    });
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
      if (doc.year !== undefined && Number(doc.year) !== C.year()) { x.state = 'bad'; x.msg = '年度が違います（ファイル ' + doc.year + '年度・計画 ' + C.year() + '年度）'; return; }   // 年度の無いファイル（本部の PC が作る）＝いまの計画の年度
      x.doc = doc; x.dept = doc.dept; x.year = doc.year || C.year(); x.count = doc.items.length;
      x.instore = doc.items.filter(function (c) { return c.kind === '店内'; }).length;
      x.made = String(doc.made || ''); x.tool = /^[0-9a-f]{12}$/.test(String(doc.tool || '')) ? doc.tool : '';
      var cur = C.meta().cand && C.meta().cand[x.dept];
      if (cur && cur.made && x.made && x.made < String(cur.made)) { x.state = 'old'; x.msg = oldText(cur, x) + OLD_HOW; }   // いま入っている候補より前に作った（窓口も同じく止める）
      UP.files.forEach(function (y) {                            // 同じ部門は1つ: 新しく作った方を使う（同じなら後から置いた方）
        if (y === x || y.dept !== x.dept || y.year !== x.year || (y.state !== 'ok' && y.state !== 'old') || !x.doc) return;
        var lose = String(y.made) > x.made ? x : y;
        lose.state = 'bad'; lose.msg = '同じ部門の、より新しい候補を置いた（新しい物を使う）'; lose.doc = null;
      });
    }, function () { x.state = 'bad'; x.msg = '読めませんでした'; });
  }
  function drawUp() {
    var list = $('#upList'), go = $('#upGo'); if (!list) return;
    C.clear(list);
    if (!UP.files.length) { list.appendChild(el('p', { class: 'hint', text: 'まだ置いていません。' })); if (go) { go.disabled = true; go.textContent = '取り込む'; go.classList.remove('warnb'); } return; }
    var tb = el('tbody');
    UP.files.forEach(function (x) {
      var st = { ok: '入れられる', old: '古い候補（止めた）', bad: '入れない', done: '取り込んだ', busy: '取り込み中…' }[x.state];
      tb.appendChild(el('tr', { class: 'up-' + x.state }, el('td', { class: 'stick l', text: x.name }), el('td', { class: 'l', text: x.dept || '' }), el('td', { class: 'l', text: x.made ? x.made.slice(5, 16) + (x.tool ? '・' + x.tool : '') : '' }), el('td', { class: 'num', text: x.count ? String(x.count) : '' }),
        el('td', { class: 'num', text: x.instore !== undefined ? String(x.instore) : '' }), el('td', { class: 'l' }, el('b', { text: st }), x.msg ? el('span', { class: 'sub', text: x.msg }) : null)));
    });
    list.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tUp' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: 'ファイル' }), el('th', { class: 'l', text: '部門' }), el('th', { class: 'l', text: '作った日・台本' }), el('th', { text: '品' }), el('th', { text: 'インストア' }), el('th', { class: 'l', text: 'どうなる' }))), tb)));
    var n = UP.files.filter(function (x) { return x.state === 'ok'; }).length, nOld = UP.files.filter(function (x) { return x.state === 'old'; }).length;
    if (go) { go.disabled = !n && !nOld; go.textContent = n || !nOld ? '取り込む（' + n + ' 部門）' : '古い候補も入れる（' + nOld + ' 部門）'; go.classList.toggle('warnb', !n && nOld > 0); }
  }
  function drawNow(box) {
    C.clear(box);
    var m = C.meta(), tb = el('tbody');
    m.depts.forEach(function (d) {
      var c = m.cand && m.cand[d.name];
      tb.appendChild(el('tr', null, el('td', { class: 'stick l', text: d.name }), el('td', { class: 'num', text: c ? String(c.count) : '' }), el('td', { class: 'l', text: c ? c.base : 'まだ' }),
        el('td', { class: 'l', text: c ? String(c.made || '').slice(0, 16) : '' }), el('td', { class: 'l code', text: c ? c.tool || '―' : '' }), el('td', { class: 'l', text: c ? (c.at || '').slice(0, 16) : '' })));
    });
    box.appendChild(el('h4', { text: 'いま入っている候補' }));
    box.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tCandNow' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '部門' }), el('th', { text: '品' }), el('th', { class: 'l', text: '前年の元' }), el('th', { class: 'l', text: '作った日' }), el('th', { class: 'l', text: '台本' }), el('th', { class: 'l', text: '取り込んだ時刻' }))), tb)));
  }
  /**
   * 1部門ずつ送る（窓口の1回の大きさに収める）。2つずつ並べて待ちを縮める（窓口は鍵の中で1つずつ書く）。同じ送りの札で、二重には入らない。
   * 入れられる物が無く、古い候補（止めた物）だけ残っていれば、押し直し＝古い候補も入れる（force）。
   */
  function send(go) {
    var todo = UP.files.filter(function (x) { return x.state === 'ok'; }), force = false;
    if (!todo.length) { todo = UP.files.filter(function (x) { return x.state === 'old'; }); force = true; }
    if (!todo.length) return;
    go.disabled = true; var t0 = performance.now(); var okN = 0, next = 0, used = [];
    var uw = C.waitIn($('#upWait'), '候補を取り込んでいます（' + todo.length + ' 部門）…', false, true);   // 取り込みの段の頭（行の中の札・待ちの表示はこれ1つ・30 秒で止めない）
    function one() {
      var x = todo[next++]; if (!x) return Promise.resolve();
      x.op = x.op || C.newOpId(); x.state = 'busy'; drawUp();
      var a = { file: x.doc, opId: x.op }; if (force) a.force = true;
      return C.api('importCandidates', a).then(function (r) {
        if (r.ok === false && r.old) { x.state = 'old'; x.op = null; x.msg = r.message + OLD_HOW; return; }   // 窓口も古い候補を止めた
        var u = (r.tool ? '台本 ' + r.tool : '台本の印なし') + '（' + String(r.made || '').slice(5, 16) + ' に作った）';
        x.state = 'done'; okN++; x.msg = r.count + ' 品（インストア ' + r.instore + '・確かめて ' + r.check + '）' + (r.autoCat ? '・計画の ' + r.autoCat + ' 行に分類を入れた' : '') + (r.autoCost ? '・' + r.autoCost + ' 行に原価を入れた' : '') + (r.moved ? '・全社の1行へ移した ' + r.moved + ' 件' : '') +
          (r.bakery ? (r.bakery.count ? '・ベーカリー ' + r.bakery.count + ' 品を分けて入れた' : '・ベーカリーは自分の候補があるので入れていない') : '') + '・' + u;
        if (used.indexOf(u) < 0) used.push(u);
        delete S.data[x.dept]; if (r.bakery) delete S.data['ベーカリー'];
      }, function (e) { x.state = 'bad'; x.msg = e.message || '入れられませんでした'; }).then(function () { drawUp(); return one(); });
    }
    var chain = Promise.all([one(), one()]);
    chain.then(function () {
      uw.end(); drawUp(); C.perf('candImport', performance.now() - t0);
      var nOld = UP.files.filter(function (x) { return x.state === 'old'; }).length;
      var msg = (okN ? okN + ' 部門を取り込みました。入れた候補: ' + used.join('・') + '。' : '') + (nOld ? '古い候補 ' + nOld + ' 部門は止めました（' + OLD_HOW + '）' : '');
      return C.reload().then(function () { var now = $('#upNow'); if (now) drawNow(now); C.pop($('#upGo'), msg || '取り込みませんでした。', okN > 0 && !nOld); });
    }).catch(function (e) { uw.end(); drawUp(); C.pop(go, e.message || '取り込めませんでした'); });
  }
  function go(sub) { if (sub) S.sub = sub; }
  function forget() { S.data = Object.create(null); S.keys = Object.create(null); S.pairOf = Object.create(null); }
  /** サイドで部門を押した: 全部門は部門の一覧から（前に押した部門を出したままにしない・0.2.8） */
  function sideDept() { S.dept = ''; }
  root.KeikakuCand = { render: render, adminCard: adminCard, go: go, forget: forget, sideDept: sideDept, _S: S };
})(typeof self !== 'undefined' ? self : this);
