// 4. 店への割り振り（段2-1・0.3.0）。KeikakuAlloc.render(host, ctx)・go({ id, dept })・bump・forget
//   店の数は保管しない: 全店の月の数 × 店の割合（前の12か月の売れ方）＋手で直した数 から計算する（alloc_core.js・窓口と同じ計算）。
//   軽くする工夫: 割合と手直しは、この画面を開いたときに部門ごとに1回だけ読む（getStores）。品を替える・店を替えるは読み込みなし。表は1回だけ作り、数だけを入れ替える。
//   直す: 先に画面を変え、窓口の答えで合わせる（食い違い・断りは、押した所に出す）。書けるのは本部のアカウントだけ（窓口でも毎回確かめる）。
(function (root) {
  'use strict';
  var P = root.PlanCore, A = root.AllocCore, B = root.AllocBook, W = root.PopWin;                             // W＝小窓（_共通/小窓 の写し）
  var C = null;                                         // ctx（room.js から）
  var S = { dept: '', by: 'item', item: Object.create(null), store: Object.create(null), only: 'all', data: Object.create(null), loading: Object.create(null), stage: null, stageEl: null };
  var T = null;                                         // いま出ている表 { by, dept, D, w, table, rows… }
  var base = Object.create(null);                       // 送っている間の、窓口で確かめた形 { 行の番号: { n: 送っている数, item, row } }
  var WF = { i: ['この品の売れ方', ''], c: ['分類の売れ方', 'この品の売れた記録が無いので、同じ分類の売れ方で割り振っています。'], e: ['同じ数ずつ', 'この品も分類も売れた記録が無いので、同じ数ずつ割り振っています。'] };
  var BACK_ALL = '↺ 全部の店を自動に戻す', ONLY = { all: '全部', hand: '手で直した品', guess: '推定の割合の品' };

  function el() { return C.el.apply(null, arguments); }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function num(v) { return v ? P.fmt(v) : '0'; }
  function areaOf(it) { return it.area || P.AREA_ALL; }
  function md(s) { var p = String(s || '').slice(0, 10).split('-'); return p.length === 3 ? Number(p[1]) + '月' + Number(p[2]) + '日' : ''; }
  function accent(d) { return (P.DEPT_COLORS[d] || { accent: '#94a3b8' }).accent; }
  function fyOf(it) { return P.sum(it.months, P.OPS_FROM, P.NM); }

  /** 小窓: 押した所のすぐ横に出す（置き方と閉じ方は部品が持つ）。fill(中身の箱, 閉じる) */
  function win(at, title, fill, find) {
    var b = W.open(at, { label: title, find: find }); if (!b) return;           // 同じ所をもう一度押した＝閉じた
    b.appendChild(el('p', { class: 'pwt' }, el('b', { text: title }))); fill(b, function () { W.close(true); }); W.place();
  }

  // ---------------- データ ----------------
  function curDept() { var d = C.dept(); return d !== '全部門' ? d : (S.dept && C.deptNames().indexOf(S.dept) >= 0 ? S.dept : ''); }
  function itemsOf(dept) { return C.items().filter(function (it) { return it.dept === dept; }); }
  function candOf(d) { return (C.meta().cand || {})[d] || {}; }
  function noteNone(D) { itemsOf(D.dept).forEach(function (it) { if (!D.rows[it.id]) D.none[it.id] = it.ver; }); return D; }
  /** 手元の割合が、いまの計画の行と合っているか（ほかの画面で行が足された・まとめられた・ほかの人が直した → 読み直す） */
  function fresh(D) {
    if (D.year !== C.year()) return false;
    if (D.wait) return !candOf(D.dept).st;
    return itemsOf(D.dept).every(function (it) { return D.rows[it.id] ? D.rows[it.id].ver === it.ver : D.none[it.id] === it.ver; });
  }
  function prep(d) {
    var D = { dept: d.dept, year: d.year, wait: !!d.wait, stores: d.stores || [], rows: Object.create(null), none: Object.create(null), q: Object.create(null), n: Object.create(null), sname: Object.create(null), areas: [] };
    D.order = B.orderOf(D.stores); D.area = B.areaMap(D.stores);
    D.stores.forEach(function (x) { D.sname[x.no] = x.name; if (D.areas.indexOf(x.area) < 0) D.areas.push(x.area); });
    (d.rows || []).forEach(function (r) { if (!r.fx) r.fx = {}; D.rows[r.id] = r; });
    return noteNone(D);
  }
  function load(dept, force) {
    if (!force && S.loading[dept]) return S.loading[dept];
    var p = C.flush().then(function () { return C.api('getStores', { dept: dept }); }).then(prep).then(function (D) {
      return fresh(D) ? D : C.reload().then(function () { return noteNone(D); });       // 計画の行のほうが古かった（ほかの人が直した）→ 計画も読み直す
    }).then(function (D) { S.data[dept] = D; delete S.loading[dept]; return D; }, function (e) { delete S.loading[dept]; throw e; });
    S.loading[dept] = p; return p;
  }
  /** 品の15か月の店の数（変わっていなければ、前の計算を使う） */
  function qOf(D, it) {
    var row = D.rows[it.id], sig = it.months.join() + '|' + row.ver + '|' + (D.n[it.id] || 0), c = D.q[it.id];
    if (!c || c.sig !== sig) c = D.q[it.id] = { sig: sig, q: B.quantities(B.full(it, row), D.order) };
    return c.q;
  }
  function touch(D, id) { D.n[id] = (D.n[id] || 0) + 1; }
  function fxCount(row) { var n = 0; Object.keys(row.fx).forEach(function (m) { n += Object.keys(row.fx[m]).length; }); return n; }
  function fixed(row, m, s) { return has(row.fx, m) && has(row.fx[m], s); }
  function sums(a) { return { jm: P.sum(a, 0, P.OPS_FROM), fy: P.sum(a, P.OPS_FROM, P.NM) }; }
  function seriesOf(q, s) { return q.map(function (x) { return x[s] || 0; }); }
  function counts(D) { var c = { hand: 0, guess: 0 }; itemsOf(D.dept).forEach(function (it) { var r = D.rows[it.id]; if (r && fxCount(r)) c.hand++; if (r && r.wf !== 'i') c.guess++; }); return c; }
  /** 出す品: 部門・探す字・絞るチップ */
  function listOf(D) {
    return itemsOf(D.dept).filter(function (it) {
      var row = D.rows[it.id];
      if (S.only === 'hand' && !(row && fxCount(row))) return false;
      if (S.only === 'guess' && !(row && row.wf !== 'i')) return false;
      return C.match(it);
    });
  }

  // ---------------- 直す（先に画面を変え、窓口の答えで合わせる） ----------------
  function hold(D, it) {
    if (base[it.id]) return base[it.id];
    var o = { months: it.months.slice(), ver: it.ver, at: it.at, by: it.by }; if (it.stN) o.stN = it.stN; if (it.am) o.am = it.am;
    return (base[it.id] = { n: 0, item: o, row: D.rows[it.id] });
  }
  function change(D, it, next, action, body, anchor, o) {
    var t0 = performance.now();
    hold(D, it);
    if (next) { it.months = next.months; D.rows[it.id] = Object.assign({}, D.rows[it.id], { fx: next.fx }); touch(D, it.id); paint(it.id); }
    (function send() {
      hold(D, it).n++;
      C.enqueue(function () { return C.api(action, body); }).then(function (r) {
        settle(D, it, r); C.perf(action, performance.now() - t0);
        if (r && !r.ok) C.pop(live(anchor), r.message || '直せませんでした'); else if (o && o.ok) o.ok(r);
      }, function (e) {
        settle(D, it, null);
        if (!C.writeErr(e, '直せませんでした', send)) C.pop(live(anchor), e.message || '直せませんでした');
      });
    })();
  }
  /** 答えが全部そろったら、窓口の形に合わせる（まだ送っている物があるうちは、画面の数を巻き戻さない） */
  function settle(D, it, r) {
    var b = base[it.id]; if (!b) return;
    if (r && r.item) { b.item = r.item; b.row = r.row || Object.assign({}, b.row, { ver: r.item.ver }); }
    if (--b.n > 0) return;
    delete base[it.id];
    delete it.stN; delete it.am; Object.assign(it, b.item);
    if (!b.row.fx) b.row.fx = {};
    D.rows[it.id] = b.row; touch(D, it.id); paint(it.id);
  }
  /** 描き直しで押した所が無くなっていたら、表の頭の所に出す */
  function live(a) { return a && a.isConnected ? a : $('.al-head') || $('#alHint'); }
  function say(r) { return r.code === A.LOW ? '手で直した店の計（' + P.fmt(r.fixed) + '）より少なくできません。直した店を自動に戻してから変えます。' : r.code === A.FULL ? 'この月は、店の数を全部手で決めています。店の数を直してください。' : r.code === A.BIG ? '大きすぎます（全店の計は 999万9999 まで）' : '直せませんでした'; }
  function setCell(D, it, s, m, v, inp) {
    var was = qOf(D, it)[m][s] || 0, r = A.setStore(B.full(it, D.rows[it.id]), m, s, v, was, D.order);
    if (!r.ok) return say(r);
    var set = {}, bf = {}; set[m] = v; bf[m] = was;
    change(D, it, r.row, 'setStore', { id: it.id, store: s, set: set, before: bf, opId: C.newOpId() }, inp);
    return '';
  }
  function setTotal(D, it, m, v, inp) {
    var was = it.months[m] || 0, r = A.setTotal(B.full(it, D.rows[it.id]), m, v, D.order);
    if (!r.ok) return say(r);
    change(D, it, r.row, 'saveCell', { id: it.id, field: 'm' + m, value: v, before: was, opId: C.newOpId() }, inp);
    return '';
  }
  /** 自動に戻す: s＝1つの店 か null（全部の店）・手で直した月だけを送る */
  function toAuto(D, it, s, ms, anchor) {
    var row = D.rows[it.id];
    ms = (ms || P.PERIOD.map(function (p) { return p.i; })).filter(function (m) { return s === null ? has(row.fx, m) : fixed(row, m, s); });
    if (!ms.length) return;
    var r = A.unlock(B.full(it, row), s, ms, D.order), set = {};
    if (!r.ok) { C.pop(live(anchor), say(r)); return; }
    ms.forEach(function (m) { set[m] = null; });
    change(D, it, r.row, 'setStore', { id: it.id, store: s, set: set, opId: C.newOpId() }, anchor);
  }

  // ---------------- 画面 ----------------
  function render(host, ctx) {
    C = ctx; T = null; if (W) W.close(false);
    var tok = C.token(), dept = curDept();
    host.appendChild(el('div', { class: 'tools', id: 'alTools' }, el('h2', { text: '4. 店への割り振り' }), el('span', { class: 'hint', id: 'alHint', text: C.meta().label + '・' + (dept || '全部門') + (dept && !C.canWrite(dept) ? '・見るだけ' : '') }), el('span', { class: 'sp' })));
    if (C.dept() === '全部門') {
      host.appendChild(el('div', { class: 'chips al-depts', role: 'group', 'aria-label': '割り振りの部門' }, el('span', { class: 'hint', text: '部門' }), ['全部門'].concat(C.deptNames()).map(function (d) {
        var on = d === (dept || '全部門');
        return el('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-adept': d, text: d, on: { click: function () { S.dept = d === '全部門' ? '' : d; again(); } } });
      })));
    }
    var body = el('div', { id: 'alBody' }); host.appendChild(body);
    if (!dept) { drawAll(body); C.done(); return; }
    var D = S.data[dept];
    if (D && fresh(D)) { draw(body, D); return; }
    (function open() {
      var t0 = performance.now(), w = C.waitIn(body, '店の割合を読んでいます…', true);
      load(dept).then(function (D2) {
        w.end(); if (tok !== C.token()) return;
        C.side(); draw(body, D2); C.perf('allocOpen', performance.now() - t0);
      }, function (e) {
        w.end(); if (tok !== C.token()) return;
        if (root.Mitsubachi && /^(NET|TIMEOUT|BUSY)$/.test(e.code || '')) root.Mitsubachi.error(body, { title: '店の割合を読めませんでした', text: e.message, retryLabel: 'もう一度', onRetry: function () { C.clear(body); open(); } });
        else body.appendChild(el('p', { class: 'bad', text: e.message || '店の割合を読めませんでした' }));
        C.done();
      });
    })();
  }
  /** 見方・絞り方を替える（打ちかけの欄を送ってから描き直す） */
  function again() { C.flush(); C.rerender(); }
  /** 全部門＝部門の一覧（読み込みなし・押すとその部門） */
  function drawAll(body) {
    var tb = el('tbody');
    C.deptNames().forEach(function (n) {
      var its = itemsOf(n), st = !!candOf(n).st, hand = its.filter(function (it) { return it.stN; }).length;
      function open() { S.dept = n; again(); }
      var td0 = el('td', { class: 'stick l' }, el('button', { type: 'button', class: 'dgo', 'data-dept': n, text: n, on: { click: function (e) { e.stopPropagation(); open(); } } }));
      td0.style.borderLeft = '5px solid ' + accent(n);
      tb.appendChild(el('tr', { class: st ? 'has' : 'none', on: { click: open } }, td0,
        el('td', { class: 'num', text: num(its.length) }), el('td', { class: 'num', text: num(its.reduce(function (s, it) { return s + fyOf(it); }, 0)) }),
        el('td', { class: 'num', text: num(hand) }), el('td', { class: 'l', text: st ? '入っている' : 'まだ' })));
    });
    body.appendChild(el('p', { class: 'hint', text: '部門を押すと、その部門の店の数が開きます。' }));
    body.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tAllocAll' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '部門' }),
      th2('計画の品', '品'), th2('年度の計', '数量'), th2('手で直した品', '品'), el('th', { class: 'l', text: '店の割合' }))), tb)));
  }
  function th2(a, b, cls) { return el('th', { class: cls || null }, a, b ? el('span', { class: 'unit', text: b }) : null); }
  function card(host, title, text) {
    var on = function () { C.jump('plan'); };
    if (root.Mitsubachi) root.Mitsubachi.empty(host, { title: title, text: text, actionLabel: '計画を書く', onAction: on });
    else host.appendChild(el('div', { class: 'stage' }, el('h3', { text: title }), el('p', { class: 'note', text: text }), el('button', { type: 'button', class: 'btn pri', text: '計画を書く', on: { click: on } })));
    C.done();
  }
  function draw(body, D) {
    C.clear(body); T = null;
    var its = itemsOf(D.dept), a = C.meta().candAuto || {};
    if (!its.length) { card(body, 'この部門の計画はまだありません', '「1. 候補から選ぶ」か「2. 計画を書く」で品を足すと、店の数が出ます。'); return; }
    if (D.wait) { card(body, 'この部門は、店の割合がまだ入っていません', '次の候補の取り込み' + (a.on && a.next ? '（' + md(a.next) + '）' : '') + 'で入ります。全店の月の数は、いまも「2. 計画を書く」で書けます。'); return; }
    var cnt = counts(D);
    if (S.only !== 'all' && !cnt[S.only]) S.only = 'all';
    var list = listOf(D);
    fileButtons(D, list);
    S.stageEl = el('div', { id: 'alStage' }); body.appendChild(S.stageEl);
    if (S.stage && S.stage.dept === D.dept) showStage(D);
    body.appendChild(el('div', { class: 'al-bar' },
      el('div', { class: 'tabs', role: 'tablist', 'aria-label': '見方' }, [['item', '品で見る'], ['store', '店で見る']].map(function (x) {
        var on = S.by === x[0];
        return el('button', { type: 'button', role: 'tab', class: 'tab' + (on ? ' on' : ''), 'aria-selected': String(on), 'data-by': x[0], text: x[1], on: { click: function () { S.by = x[0]; again(); } } });
      })),
      el('div', { class: 'chips', role: 'group', 'aria-label': '絞る' }, el('span', { class: 'hint', text: '絞る' }), ['all', 'hand', 'guess'].map(function (k) {
        var on = S.only === k;
        return el('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-only': k, disabled: k !== 'all' && !cnt[k], text: ONLY[k] + (k === 'all' ? '' : ' ' + cnt[k]), on: { click: function () { S.only = k; again(); } } });
      })),
      el('span', { class: 'al-key' }, el('span', { class: 'hand', text: '手' }), '手で直した数'),
      el('button', { type: 'button', class: 'ask', id: 'alHow', 'aria-expanded': 'false', text: '割り振りの決め方 ?', on: { click: function (e) { howTo(e.currentTarget); } } })));
    if (!list.length) { body.appendChild(el('p', { class: 'empty', text: C.q() ? '当てはまる品がありません。探す字を消してください。' : '当てはまる品がありません。' })); C.done(); return; }
    var left = el('div', { class: 'al-list', id: 'alList', role: 'listbox', 'aria-label': S.by === 'item' ? '品' : '店' }), pane = el('div', { id: 'alPane' });
    var box = el('div', { class: 'al' }, left, pane); body.appendChild(box);
    box.style.setProperty('--altop', Math.round(box.getBoundingClientRect().top + window.scrollY) + 'px');       // 表と一覧の高さを、画面の残りに合わせる（ページと表の二重のスクロールにしない）
    left.addEventListener('keydown', arrows);
    if (S.by === 'item') { drawItemList(left, D, list); pickItem(D, S.item[D.dept]); C.done(); }
    else { drawStoreList(left, D, list); pickStore(D, S.store[D.dept], list); }                     // 行は少しずつ足す（終わりの合図は renderRows が出す）
  }
  function howTo(btn) {
    win(btn, '割り振りの決め方', function (b) {
      ['全店の月の数を、前の12か月にその品が売れた数の割合で、店に分けます。', '売れた記録が無い品は、同じ分類の売れ方で分けます。それも無ければ、同じ数ずつです（推定の割合の品）。', '1つの店の数を直すと、その店は動かなくなり、全店の数がその分だけ増減します。ほかの店は変わりません。', '全店の数を変えると、手で直していない店にだけ配り直します。', '「自動に戻す」は、いまの全店の数を割合で分け直します（全店の数は変わりません）。'].forEach(function (t) { b.appendChild(el('p', { text: t })); });
    }, function () { return $('#alHow'); });
  }

  // ---- 左の一覧 ----
  function tagsOf(row) {
    if (!row) return [el('span', { class: 'tag wf', text: '割合まだ' })];
    var n = fxCount(row), out = [];
    if (n) out.push(el('span', { class: 'hand', text: '手 ' + n }));
    if (row.wf !== 'i') out.push(el('span', { class: 'tag wf', text: WF[row.wf][0] }));
    return out;
  }
  function drawItemList(left, D, list) {
    list.forEach(function (it) {
      left.appendChild(el('button', { type: 'button', class: 'al-it', role: 'option', 'data-id': it.id, 'aria-selected': 'false' }, el('b', { text: it.name }),
        el('span', { class: 'sub' }, areaOf(it) !== P.AREA_ALL ? el('span', { class: 'tag area', text: areaOf(it) }) : null, el('span', { class: 'yr', text: '年度 ' + num(fyOf(it)) }), el('span', { class: 'tags' }, tagsOf(D.rows[it.id])))));
    });
    left.addEventListener('click', function (e) { var b = e.target.closest('button.al-it'); if (b) { C.flush(); pickItem(D, b.getAttribute('data-id')); } });
  }
  function drawStoreList(left, D, list) {
    var on = Object.create(null); list.forEach(function (it) { if (D.rows[it.id]) B.storesFor(it, D.rows[it.id], D.stores).forEach(function (s) { on[s.no] = 1; }); });
    D.areas.forEach(function (a) {
      var ss = D.stores.filter(function (s) { return s.area === a && on[s.no]; }); if (!ss.length) return;
      left.appendChild(el('div', { class: 'al-ar', text: a }));
      ss.forEach(function (s) { left.appendChild(el('button', { type: 'button', class: 'al-it st', role: 'option', 'data-store': String(s.no), 'aria-selected': 'false' }, el('b', { text: s.name }), s.closed ? el('span', { class: 'tag wf', text: '閉店' }) : null)); });
    });
    left.addEventListener('click', function (e) { var b = e.target.closest('button.al-it'); if (b) { C.flush(); pickStore(D, Number(b.getAttribute('data-store')), list); } });
  }
  function arrows(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var all = $$('button.al-it', e.currentTarget), i = all.indexOf(document.activeElement), t = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (i >= 0 && t) { e.preventDefault(); t.focus(); t.click(); }
  }
  function mark(attr, v) {
    $$('#alList .al-it').forEach(function (b) {
      var on = b.getAttribute(attr) === String(v), l = b.parentNode;
      if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
      if (on && (b.offsetTop < l.scrollTop || b.offsetTop + b.offsetHeight > l.scrollTop + l.clientHeight)) l.scrollTop = Math.max(0, b.offsetTop - 60);
    });
  }

  // ---- 表の部品 ----
  /** 升: 書ける人は入れる欄・見るだけの人は字だけ */
  function cell(w, label) { return w ? el('input', { class: 'n', inputmode: 'numeric', autocomplete: 'off', 'aria-label': label || null }) : el('span', { class: 'v' }); }
  function put(x, v) {
    var s = num(v);
    if (x.tagName !== 'INPUT') { if (x.textContent !== s) x.textContent = s; return; }
    var dirty = x._o !== undefined && x.value !== x._o;               // 打っている途中の欄は、字に触らない
    x._o = s; if (!dirty && x.value !== s) x.value = s;
    var n = s.length > 7 ? 'n xl' : s.length > 5 ? 'n big' : s.length > 4 ? 'n mid' : 'n'; if (x.className !== n) x.className = n;       // けた数の多い数が切れないように
  }
  function putHand(td, on, label) {
    if (td.classList.contains('fx') === on) return;
    td.classList.toggle('fx', on);
    if (on) td.insertBefore(el('button', { type: 'button', class: 'hand', tabindex: '-1', 'aria-haspopup': 'dialog', 'aria-label': label + ' は手で直した数。押すと自動に戻せる', text: '手' }), td.firstChild);
    else td.removeChild(td.querySelector('button.hand'));
  }
  function text(td, v) { var s = typeof v === 'string' ? v : num(v); if (td.textContent !== s) td.textContent = s; }
  function headRow(first, w) {
    var tr = el('tr', { class: 'hd' }, first, th2('前の12か月', '売れた数量'));
    if (S.by === 'item') tr.appendChild(th2('割合', '%'));
    P.PERIOD.forEach(function (p, i) { tr.appendChild(el('th', { class: i === P.OPS_FROM || !i ? 'fy' : null }, el('span', { class: 'sm', text: C.monthTop(i) }), p.m + '月')); });
    tr.appendChild(th2('1〜3月の計', '数量', 'fy')); tr.appendChild(th2('年度の計', '4〜翌3月')); if (w) tr.appendChild(el('th', null, el('span', { class: 'sm', text: '自動に' }), '戻す'));
    return tr;
  }
  /** 1行の升を足す → { tr, td: 月の升, x: 欄, ly, share, jm, fy, back } */
  function line(tr, tag, w, input, share, label) {
    var o = { tr: tr, td: [], x: [] };
    tr.appendChild(o.ly = el(tag, { class: 'num ref' })); if (share) tr.appendChild(o.share = el(tag, { class: 'num ref' }));
    for (var m = 0; m < P.NM; m++) {
      var td = el(tag, { class: 'num' + (input ? ' c' : '') + (m === P.OPS_FROM || !m ? ' fy' : ''), 'data-m': String(m) });
      if (input) { var x = cell(w, label ? label + ' ' + P.PERIOD[m].label : null); td.appendChild(x); o.x.push(x); }
      o.td.push(td); tr.appendChild(td);
    }
    tr.appendChild(o.jm = el(tag, { class: 'num fy' })); tr.appendChild(o.fy = el(tag, { class: 'num' })); if (w) tr.appendChild(o.back = el(tag));
    return o;
  }
  function backCell(r, any, name) {
    if (!r.back) return;
    var b = r.back.firstChild;
    if (any && !b) r.back.appendChild(el('button', { type: 'button', class: 'rs', 'aria-label': name + ' を自動に戻す', text: '↺ 戻す' })); else if (!any && b) r.back.removeChild(b);
  }
  /** 欄の動き（どちらの表も同じ）: 0.7 秒で自動保存・離れたらすぐ・Enter で下の行へ・Esc で取り消す */
  function bind(t) {
    var table = t.table, D = t.D;
    table.addEventListener('focusin', function (e) { if (e.target.tagName === 'INPUT') e.target.select(); });
    table.addEventListener('input', function (e) { var x = e.target; if (x.tagName !== 'INPUT') return; x._flush = flush; C.schedule(x, flush); });
    table.addEventListener('focusout', function (e) { if (e.target.tagName === 'INPUT') flush(e.target); });
    table.addEventListener('keydown', function (e) {
      var x = e.target; if (x.tagName !== 'INPUT') return;
      if (e.key === 'Enter') { e.preventDefault(); flush(x); down(x, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape' && x._o !== undefined) { C.drop(x); x.value = x._o; }
    });
    table.addEventListener('click', function (e) {
      var h = e.target.closest('button.hand'); if (h) { handPop(D, h); return; }
      var r = e.target.closest('button.rs'); if (r) { var k = keyOf(r); toAuto(D, k.it, k.s, null, r); }
    });
    function flush(x) {
      C.drop(x);
      if (x._o === undefined || x.value === x._o || !x.isConnected) return;
      var k = keyOf(x), r = P.readNum(x.value, 'qty'), old = x._o, msg;
      if (!k.it) return;
      if (!r.ok) { C.pop(x, r.msg); x.value = old; return; }
      if (num(r.value) === old) { x.value = old; return; }
      x._o = x.value = num(r.value);
      msg = k.s === null ? setTotal(D, k.it, k.m, r.value, x) : setCell(D, k.it, k.s, k.m, r.value, x);
      if (msg) { x._o = x.value = old; C.pop(x, msg); }
    }
  }
  function down(inp, dir) {
    var td = inp.closest('td,th'), tr = td.parentNode, col = Array.prototype.indexOf.call(tr.children, td), all = $$('tr', tr.closest('table'));
    for (var i = all.indexOf(tr) + dir; i >= 0 && i < all.length; i += dir) { if (all[i].hidden) continue; var c = all[i].children[col], n = c && c.querySelector('input'); if (n) { n.focus(); return; } }
  }
  /** 欄・釦 → どの品の・どの店の・何月か（s が null＝全店の数） */
  function keyOf(x) {
    var tr = x.closest('tr'), m = x.closest('td,th').getAttribute('data-m'), item = T.by === 'item';
    return { it: C.item(item ? T.id : tr.getAttribute('data-id')), s: !item ? T.st.no : tr.hasAttribute('data-store') ? Number(tr.getAttribute('data-store')) : null, m: m === null ? -1 : Number(m) };
  }
  /** 「手」を押すと: 手で直した数と自動の数を並べて出し、その場で戻せる */
  function handPop(D, btn) {
    var k = keyOf(btn), row = D.rows[k.it.id], u = A.unlock(B.full(k.it, row), k.s, [k.m], D.order), auto = u.ok ? num(A.monthOf(u.row, k.m, D.order).q[k.s] || 0) : '—';
    var ms = Object.keys(row.fx).filter(function (m) { return has(row.fx[m], k.s); }).map(Number);
    win(btn.closest('td'), D.sname[k.s] + '・' + P.PERIOD[k.m].label, function (b, close) {
      b.appendChild(el('p', null, '手で直した数 ', el('b', { text: num(row.fx[k.m][k.s]) }), '　自動なら ', el('b', { text: auto })));
      if (!C.canWrite(D.dept)) return;
      b.appendChild(el('div', { class: 'acts' }, el('button', { type: 'button', class: 'btn sm', 'data-back': 'cell', text: '↺ この月を自動に戻す', on: { click: function () { close(); toAuto(D, k.it, k.s, [k.m], btn); } } }),
        ms.length > 1 ? el('button', { type: 'button', class: 'btn sm', 'data-back': 'store', text: '↺ この店の ' + ms.length + ' か月を戻す', on: { click: function () { close(); toAuto(D, k.it, k.s, ms, btn); } } }) : null));
    });
  }
  function headBox(dept, name, sub, tiles) {
    var h = T.head; C.clear(h);
    h.appendChild(el('div', { class: 'nmb', style: { borderLeftColor: accent(dept) } }, el('b', { class: 'nm', text: name }), el('span', { class: 'sub' }, sub)));
    tiles.forEach(function (x) { h.appendChild(el('span', { class: 'tl' }, x[0] + ' ', el('b', { text: num(x[1]) }), x[2] || null)); });
    return h;
  }

  // ---- 品で見る（店 × 月） ----
  function pickItem(D, id) {
    var t0 = performance.now(), b = $('#alList .al-it[data-id="' + (id || '') + '"]') || $('#alList .al-it'), it = C.item(b.getAttribute('data-id')), pane = $('#alPane'), row = D.rows[it.id];
    if (W) W.close(false);
    S.item[D.dept] = it.id; mark('data-id', it.id);
    if (!row) { C.clear(pane); T = null; pane.appendChild(el('div', { class: 'al-head' }, el('b', { class: 'nm', text: it.name }))); pane.appendChild(el('p', { class: 'empty', text: 'この品は、店の割合がまだ入っていません。次の候補の取り込みで入ります。' })); return; }
    var ss = B.storesFor(it, row, D.stores), sig = ss.map(function (s) { return s.no; }).join();
    if (!T || T.sig !== sig || !T.table.isConnected) buildItem(D, pane, ss, sig);
    else { T.wrap.scrollTop = 0; T.tot.x.concat.apply(T.tot.x, T.rows.map(function (r) { return r.x; })).forEach(unset); }
    T.id = it.id; paintItem(D, it); C.perf('allocPick', performance.now() - t0);
  }
  /** 別の品・店の欄になる（前の字は残さない） */
  function unset(x) { if (x.tagName === 'INPUT') { C.drop(x); x._o = undefined; } }
  function buildItem(D, pane, ss, sig) {
    C.clear(pane);
    var w = C.canWrite(D.dept), head = el('div', { class: 'al-head' }), table = el('table', { class: 'g al-t', id: 'tAlloc' }), thead = el('thead'), tb = el('tbody'), rows = [];
    var trT = el('tr', { class: 'tot' }, el('th', { class: 'stick l', text: '全店の計' })), tot = line(trT, 'th', w, true, true, '全店');
    thead.appendChild(headRow(el('th', { class: 'stick l', text: '店' }), w)); thead.appendChild(trT);
    D.areas.forEach(function (a) {
      var mine = ss.filter(function (s) { return s.area === a; }); if (!mine.length) return;
      var tra = el('tr', { class: 'area' }, el('td', { class: 'stick l', text: a + '（' + mine.length + ' 店）' })), o = line(tra, 'td', w, false, true);
      o.area = a; o.stores = mine; tb.appendChild(tra); rows.push(o);
      mine.forEach(function (s) {
        var tr = el('tr', { 'data-store': String(s.no) }, el('td', { class: 'stick l' }, s.name, s.closed ? el('span', { class: 'tag wf', text: '閉店' }) : null)), r = line(tr, 'td', w, true, true, s.name);
        r.store = s; tb.appendChild(tr); rows.push(r);
      });
    });
    table.appendChild(thead); table.appendChild(tb);
    var wrap = el('div', { class: 'tbl-wrap al-wrap' }, table);
    pane.appendChild(head); pane.appendChild(wrap);
    T = { by: 'item', sig: sig, dept: D.dept, w: w, D: D, table: table, wrap: wrap, head: head, tot: tot, rows: rows, id: '' };
    bind(T);
  }
  function paintItem(D, it) {
    var row = D.rows[it.id], q = qOf(D, it), all = 0, per = Object.create(null), mine = row.wf === 'i';
    Object.keys(row.w).forEach(function (s) { all += row.w[s]; per[D.area[s]] = (per[D.area[s]] || 0) + row.w[s]; });
    function ref(r, v) { text(r.ly, mine ? v : ''); text(r.share, all ? (v / all * 100).toFixed(1) : ''); }
    function sumTo(r, a) { var z = sums(a); text(r.jm, z.jm); text(r.fy, z.fy); }
    it.months.forEach(function (v, m) { put(T.tot.x[m], v); }); ref(T.tot, all); sumTo(T.tot, it.months);
    T.rows.forEach(function (r) {
      var a, any = false;
      if (r.area) { a = q.map(function (x) { return r.stores.reduce(function (n, s) { return n + (x[s.no] || 0); }, 0); }); a.forEach(function (v, i) { text(r.td[i], v); }); ref(r, per[r.area] || 0); }
      else {
        a = seriesOf(q, r.store.no);
        a.forEach(function (v, i) { var f = fixed(row, i, r.store.no); any = any || f; put(r.x[i], v); putHand(r.td[i], f, r.store.name + ' ' + P.PERIOD[i].label); });
        ref(r, row.w[r.store.no] || 0); backCell(r, any, r.store.name);
      }
      sumTo(r, a);
    });
    paintHead(D, it, row);
  }
  function paintHead(D, it, row) {
    var n = fxCount(row), y = sums(it.months), w = T.w;
    var h = headBox(it.dept, it.name, [areaOf(it) !== P.AREA_ALL ? el('span', { class: 'tag area', text: areaOf(it) }) : null, it.jan + (it.spec ? '・' + it.spec : '')], [['年度の計', y.fy], ['1〜3月の計', y.jm], ['手で直した数', n, 'か所']]);
    if (row.wf !== 'i') h.appendChild(el('button', { type: 'button', class: 'ask warn', id: 'alWf', 'aria-expanded': 'false', text: '推定の割合: ' + WF[row.wf][0] + ' ?', on: { click: function (e) { win(e.currentTarget, '推定の割合', function (b) { b.appendChild(el('p', { text: WF[row.wf][1] })); }, function () { return $('#alWf'); }); } } }));
    if (!w) return;
    var back = el('button', { type: 'button', class: 'btn sm', id: 'alBack', disabled: !n, text: BACK_ALL }), re = el('button', { type: 'button', class: 'btn sm', id: 'alAgain', 'aria-expanded': 'false', text: 'いまの売れ方で取り直す ?' });
    back.addEventListener('click', function () {
      if (!back.classList.contains('armed')) { back.classList.add('armed', 'del'); back.textContent = 'もう一度押すと戻す（' + n + ' か所）'; back._t = setTimeout(function () { back.classList.remove('armed', 'del'); back.textContent = BACK_ALL; }, 4000); return; }
      clearTimeout(back._t); toAuto(D, it, null, null, null);
    });
    re.addEventListener('click', function () {
      win(re, 'いまの売れ方で取り直す', function (b, close) {
        b.appendChild(el('p', { text: '店の割合を、いちばん新しい候補の12か月の売れ方に入れ替えます。手で直した数と全店の数は変わりません。' }));
        b.appendChild(el('div', { class: 'acts' }, el('button', { type: 'button', class: 'btn sm pri', 'data-back': 'again', text: '取り直す', on: { click: function () {
          close(); change(D, it, null, 'setStore', { id: it.id, ver: it.ver, again: true, opId: C.newOpId() }, null, { ok: function (r) { C.pop(live($('#alAgain')), r.same ? 'いまの割合と同じです。' : '取り直しました。', true); } });
        } } })));
      }, function () { return $('#alAgain'); });
    });
    h.appendChild(el('span', { class: 'sp' })); h.appendChild(back); h.appendChild(re);
  }

  // ---- 店で見る（品 × 月） ----
  function pickStore(D, no, list) {
    var t0 = performance.now(), b = $('#alList .al-it[data-store="' + (no || '') + '"]') || $('#alList .al-it');
    if (W) W.close(false);
    if (!b) { $('#alPane').appendChild(el('p', { class: 'empty', text: '店の割合が入っている品がありません。' })); C.done(); return; }
    var st = D.stores.filter(function (s) { return s.no === Number(b.getAttribute('data-store')); })[0];
    S.store[D.dept] = st.no; mark('data-store', st.no);
    if (!T || !T.table.isConnected) { buildStore(D, $('#alPane'), list, st); return; }
    T.st = st; T.wrap.scrollTop = 0;
    T.rows.forEach(function (r) { r.x.forEach(unset); paintStoreRow(T, r); });
    paintStoreTotal(); C.perf('allocStore', performance.now() - t0);
  }
  function buildStore(D, pane, list, st) {
    C.clear(pane);
    var w = C.canWrite(D.dept), head = el('div', { class: 'al-head' }), table = el('table', { class: 'g al-t', id: 'tStore' }), thead = el('thead'), tb = el('tbody'), trT = el('tr', { class: 'tot' }, el('th', { class: 'stick l', id: 'alTot', text: '計' }));
    var t = T = { by: 'store', dept: D.dept, w: w, D: D, table: table, head: head, tot: line(trT, 'th', w, false, false), rows: [], byId: Object.create(null), st: st };
    thead.appendChild(headRow(el('th', { class: 'stick l', text: '品名' }), w)); thead.appendChild(trT); table.appendChild(thead); table.appendChild(tb);
    t.wrap = el('div', { class: 'tbl-wrap al-wrap' }, table); pane.appendChild(head); pane.appendChild(t.wrap);
    bind(t); paintStoreTotal();
    C.renderRows(tb, list.filter(function (it) { return D.rows[it.id]; }), function (it) {
      var tr = el('tr', { 'data-id': it.id }, el('td', { class: 'stick l nm' }, it.name, areaOf(it) !== P.AREA_ALL ? el('span', { class: 'tag area', text: areaOf(it) }) : null)), r = line(tr, 'td', w, true, false, it.name);
      r.id = it.id; t.rows.push(r); t.byId[it.id] = r; paintStoreRow(t, r);
      return tr;
    }, function () { if (T === t) paintStoreTotal(); });
  }
  function paintStoreRow(t, r) {
    var D = t.D, it = C.item(r.id), row = D.rows[r.id], st = t.st, any = false;
    r.tr.hidden = !it || !row || !B.storesFor(it, row, [st]).length; if (r.tr.hidden) return;
    var a = seriesOf(qOf(D, it), st.no), z = sums(a);
    a.forEach(function (v, i) { var f = fixed(row, i, st.no); any = any || f; put(r.x[i], v); putHand(r.td[i], f, it.name + ' ' + P.PERIOD[i].label); });
    text(r.ly, row.wf === 'i' ? row.w[st.no] || 0 : ''); text(r.jm, z.jm); text(r.fy, z.fy); backCell(r, any, it.name);
  }
  function paintStoreTotal() {
    if (!T || T.by !== 'store') return;
    var a = P.PERIOD.map(function () { return 0; }), n = 0, hand = 0, ly = 0, s = T.st.no;
    T.rows.forEach(function (r) {
      if (r.tr.hidden) return;
      var it = C.item(r.id), row = T.D.rows[r.id], q = qOf(T.D, it); n++; if (row.wf === 'i') ly += row.w[s] || 0;
      for (var m = 0; m < P.NM; m++) { a[m] += q[m][s] || 0; if (fixed(row, m, s)) hand++; }
    });
    a.forEach(function (v, i) { text(T.tot.td[i], v); }); var z = sums(a); text(T.tot.ly, ly); text(T.tot.jm, z.jm); text(T.tot.fy, z.fy);
    text($('.tot th', T.table), '計（' + n + ' 品）');
    headBox(T.dept, T.st.name, [el('span', { class: 'tag area', text: T.st.area }), T.dept], [['年度の計', z.fy], ['1〜3月の計', z.jm], ['手で直した数', hand, 'か所']]);
  }
  /** 品の数が変わった: 出ている所だけ、数を入れ替える（表は作り直さない） */
  function paint(id) {
    if (!T || !T.table.isConnected) return;
    var D = T.D, it = C.item(id); if (!it || !D.rows[id]) return;
    if (T.by === 'item') {
      var b = $('#alList .al-it[data-id="' + id + '"]');
      if (b) { $('.yr', b).textContent = '年度 ' + num(fyOf(it)); var t = $('.tags', b); C.clear(t); tagsOf(D.rows[id]).forEach(function (x) { t.appendChild(x); }); }
      if (T.id === id) paintItem(D, it);
    } else if (T.byId[id]) { paintStoreRow(T, T.byId[id]); paintStoreTotal(); }
    var cnt = counts(D); ['hand', 'guess'].forEach(function (k) { var c = $('.al-bar .chip[data-only="' + k + '"]'); if (c) { c.textContent = ONLY[k] + ' ' + cnt[k]; c.disabled = !cnt[k] && S.only !== k; } });
    if (W) W.place();
  }

  // =================================================================== 店ごとの Excel（いつもの計画の Excel とは別・押したときに作る・いま出ている品だけ）
  function fileButtons(D, list) {
    var t = $('#alTools'); $$('.xf', t).forEach(function (x) { x.remove(); });
    t.appendChild(el('button', { type: 'button', class: 'btn xf', id: 'axOut', text: '店ごとの Excel を落とす' + (C.q() || S.only !== 'all' ? '（' + list.length + ' 品）' : ''), on: { click: function () { exportBook(D); } } }));
    if (!C.canWrite(D.dept)) return;
    var inp = el('input', { type: 'file', id: 'axIn', accept: '.xlsx', hidden: true }), lab = el('label', { class: 'btn xf', id: 'axInL', tabindex: '0', role: 'button' }, '店ごとの Excel を上げる', inp);
    inp.addEventListener('change', function () { var f = inp.files && inp.files[0]; inp.value = ''; if (f) upload(D, f); });
    lab.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
    t.appendChild(lab);
  }
  function exportBook(D) {
    var btn = $('#axOut'), w = C.btnWait(btn, '作っています…'), t0 = performance.now();
    C.flush().then(function () { return new Promise(function (r) { setTimeout(r, 30); }); }).then(function () {      // 釦の「作っています…」を先に出す
      var items = listOf(D).filter(function (it) { return D.rows[it.id]; });
      if (!items.length) { w.end(); C.pop(btn, '落とせる品がありません'); return null; }
      var b = B.bookFiles({ year: C.year(), label: C.meta().label, dept: D.dept, items: items, rows: D.rows, stores: D.stores });
      return root.YakuinZip.writeZip(b.files, { compress: true }).then(function (bytes) {
        var a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), download: '店への割り振り_' + C.meta().label + '_' + D.dept + '_' + C.stamp() + '.xlsx' });
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        w.end(); S.lastBook = bytes; C.perf('allocDownload', performance.now() - t0);
        C.pop(btn, '落としました（' + P.fmt(b.items) + ' 品・' + P.fmt(b.lines) + ' 行）。' + (C.canWrite(D.dept) ? '直したら「店ごとの Excel を上げる」で入れます。' : ''), true);
      });
    }).catch(function () { w.end(); C.pop(btn, '落とせませんでした。もう一度お試しください。'); });
  }
  function userErr(t) { var e = new Error(t); e.userMessage = t; return e; }
  function closeStage() { S.stage = null; if (S.stageEl) C.clear(S.stageEl); }
  function closeBtn() { return el('button', { type: 'button', class: 'btn', id: 'alNo', text: '閉じる', on: { click: closeStage } }); }
  function upload(D, file) {
    closeStage();
    var box = el('div', { class: 'stage', id: 'alStageBox' }), X = root.YakuinXlsx, t0 = performance.now(), tok = C.token(); S.stageEl.appendChild(box);
    var w = C.waitIn(box, '読んでいます…'), rd = null;
    (async function () {
      var prob = P.checkUpload(file.name, file.size); if (prob) throw userErr(prob);
      var bytes = new Uint8Array(await file.arrayBuffer());
      prob = P.checkUpload(file.name, file.size, P.zipScan(bytes)); if (prob) throw userErr(prob);
      var book; try { book = await X.openBook(bytes); } catch (e) { throw userErr('Excel として読めませんでした（画面で落とした Excel を使ってください）。'); }
      rd = B.readBook(X, book);
      if (rd.problems.length) throw userErr(rd.problems.join(' '));
      if (rd.ctl && rd.ctl.year && rd.ctl.year !== C.year()) throw userErr('年度が違います（Excel: ' + rd.ctl.year + '年度・いま: ' + C.meta().label + '）。画面から落とし直してください。');
      if (rd.ctl && rd.ctl.dept && rd.ctl.dept !== D.dept) throw userErr('部門が違います（Excel: ' + rd.ctl.dept + '・いま: ' + D.dept + '）。左の「部門」で ' + rd.ctl.dept + ' を選んでから上げてください。');
      w.end(); w = C.waitIn(box, 'いまの中身と見比べています…');
      await reread(D.dept);
    })().then(function () {
      w.end(); if (tok !== C.token()) return;
      S.stage = { dept: D.dept, name: file.name, rd: rd, take: {}, note: '', ops: [] };
      compare(); C.rerender(); C.perf('allocUpload', performance.now() - t0);
      var sb = $('#alStageBox'); if (sb) sb.scrollIntoView({ block: 'nearest' });
    }, function (e) {
      w.end(); C.clear(box);
      box.appendChild(el('h3', { class: 'bad', text: '上げた Excel を入れられません' }));
      box.appendChild(el('p', { class: 'note', text: e.userMessage || (e.code ? e.message : '上げた Excel を読めませんでした（画面で落とした Excel を使ってください）。') }));
      box.appendChild(el('div', { class: 'acts' }, closeBtn()));
    });
  }
  /** いまの計画と店の割合を受け取り直す（自分の保存が終わってから） */
  function reread(dept) {
    return C.flush().then(function () { return Promise.all([C.api('getStores', { dept: dept }), C.reload()]); }).then(function (x) {      // 2つを同時に読む（待ちは1回分）
      var D = prep(x[0]); if (!fresh(D)) return load(dept, true);
      S.data[dept] = D; return D;
    });
  }
  /** 見比べる（not: 見比べ直しのときに、ほかの人が直した品の番号＝それ以外の品は、選んだ物を残す） */
  function compare(not) {
    var st = S.stage, had = Object.create(null); if (not) st.diff.list.forEach(function (d, i) { if (d.item && st.take[i] !== undefined && not.indexOf(d.item.id) < 0) had[d.item.id] = st.take[i]; });
    var D = S.data[st.dept], items = Object.create(null); C.items().forEach(function (it) { items[it.id] = it; });
    st.diff = B.diff(st.rd.rows, st.rd.ctl, { dept: st.dept, items: items, rows: D.rows, stores: D.stores, write: C.canWrite(st.dept) });
    st.take = {}; st.ops = []; st.diff.list.forEach(function (d, i) { if (d.item && had[d.item.id] !== undefined) st.take[i] = had[d.item.id]; });
  }
  function goText(st) { var n = 0, c = 0; st.diff.list.forEach(function (d, i) { if (B.taken(d, i, st.take)) { n++; c += d.cells.length; } }); st.n = n; return 'この内容で入れる（' + num(n) + ' 品・' + num(c) + ' か所）'; }
  function showStage(D) {
    var st = S.stage, host = S.stageEl, cnt = { change: 0, conflict: 0, bad: 0 }, list = st.diff.list, LAB = { change: '変わる', conflict: '画面で後から直した', bad: '入れない' }; C.clear(host);
    list.forEach(function (d) { cnt[d.kind]++; });
    var box = el('div', { class: 'stage', id: 'alStageBox' }, el('h3', { text: '上げた Excel の見比べ（まだ入れていません）・' + st.name }));
    if (st.note) box.appendChild(el('p', { class: 'note', text: st.note }));
    if (!st.rd.ctl) box.appendChild(el('p', { class: 'note', text: '落としたときの数の控えが無い Excel なので、いまの数と比べています。' }));
    box.appendChild(el('div', { class: 'sum' }, [['change', '変わる品', cnt.change], ['conflict', '画面で後から直した品', cnt.conflict], ['bad', '入れない行', cnt.bad], ['same', '同じ品', st.diff.same]].map(function (x) { return el('span', { class: 'k-' + x[0] }, x[1] + ' ', el('b', { text: num(x[2]) })); })));
    var tb = el('tbody');
    list.slice(0, 300).forEach(function (d, i) {
      var what = el('td', { class: 'w' }), pick = el('td', { class: 'l' }), bad = d.kind === 'bad';
      if (bad) { what.appendChild(el('span', { class: 'bad', text: d.reason })); pick.textContent = '入れない'; }
      else {
        d.what.forEach(function (x, k) { what.appendChild(document.createTextNode((k ? '・' : '') + x.store + ' ' + x.month + ' ' + num(x.from) + ' → ')); what.appendChild(el('b', { text: num(x.to) })); });
        if (d.cells.length > d.what.length) what.appendChild(document.createTextNode('　ほか ' + P.fmt(d.cells.length - d.what.length) + ' か所'));
        if (d.kind !== 'conflict') pick.textContent = 'Excel にする';
        else [['画面のまま', false], ['Excel にする', true]].forEach(function (o) {
          var r = el('input', { type: 'radio', name: 'al' + i, 'data-i': String(i), value: o[1] ? '1' : '0' }); r.checked = !!st.take[i] === o[1];
          pick.appendChild(el('label', { style: { marginRight: '10px', whiteSpace: 'nowrap' } }, r, ' ' + o[0]));
        });
      }
      tb.appendChild(el('tr', null, el('td', { class: 'stick l' }, d.name + (d.rowNo ? '（' + d.rowNo + ' 行目）' : '')), el('td', { class: 'l k-' + d.kind, text: LAB[d.kind] }),
        el('td', { class: 'num', text: bad ? '' : num(d.shops) }), el('td', { class: 'num', text: bad ? '' : num(d.from) }), el('td', { class: 'num', text: bad ? '' : num(d.to) }), what, pick));
    });
    if (list.length) box.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tAlStage' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: '品名' }), el('th', { class: 'l', text: 'どうなる' }), th2('直す店', '店'), th2('全店の計・いま', '15か月'), th2('全店の計・入れた後', '15か月'), el('th', { class: 'l', text: '変わる所（いま → Excel）' }), el('th', { class: 'l', text: 'どちらにする' }))), tb)));
    if (list.length > 300) box.appendChild(el('p', { class: 'note hint', text: 'ほか ' + P.fmt(list.length - 300) + ' 行（入れるときは全部入ります）' }));
    var go = el('button', { type: 'button', class: 'btn pri', id: 'alGo', text: goText(st), on: { click: function () { apply(D, go); } } }); go.disabled = !st.n;
    box.appendChild(el('div', { class: 'acts' }, cnt.change + cnt.conflict ? go : el('span', { class: 'hint', text: '入れる所はありません（全部同じか、入れない行だけ）。' }), el('button', { type: 'button', class: 'btn', id: 'alNo', text: 'やめる', on: { click: closeStage } })));
    box.addEventListener('change', function (e) { var r = e.target; if (r.type !== 'radio') return; st.take[Number(r.getAttribute('data-i'))] = r.value === '1'; st.ops = []; go.textContent = goText(st); go.disabled = !st.n; });
    host.appendChild(box);
  }
  /** 入れる: 升の上限で分けて順に送る（同じ送りの札を使い回す＝押し直しても二重に入らない） */
  function apply(D, btn) {
    var st = S.stage, bodies = B.bodies(st.diff.list, st.take, (C.meta().limits || {}).storeCells || 12000), w = C.btnWait(btn, '入れています…'), t0 = performance.now(), items = 0, cells = 0, last = null, rows = [], p = Promise.resolve();
    if (st.ops.length !== bodies.length) st.ops = bodies.map(function () { return C.newOpId(); });
    bodies.forEach(function (b, i) {
      p = p.then(function () { return C.enqueue(function () { return C.api('applyImport', { year: C.year(), opId: st.ops[i], adds: [], changes: [], removes: [], stores: b }); }, { wait: '店の数を入れています…' + (bodies.length > 1 ? '（' + (i + 1) + '／' + bodies.length + '）' : '') }); })
        .then(function (r) { if (!r || !r.ok) throw { stop: r || {} }; items += r.changed; cells += r.storeCells; last = r; rows = rows && r.rows ? rows.concat(r.rows) : null; });
    });
    p.then(function () {
      var N = S.data[D.dept]; C.setItems(last.items);
      if (rows && N) rows.forEach(function (r) { if (!r.fx) r.fx = {}; N.rows[r.id] = r; touch(N, r.id); });      // 入れた品の店の数は、返事に入っている（読み直さない）
      return rows && N && fresh(N) ? N : load(D.dept, true);
    }).then(function () {
      w.end(); S.stage = null; C.perf('allocApply', performance.now() - t0); C.rerender();
      if (S.stageEl) S.stageEl.appendChild(el('div', { class: 'stage', id: 'alStageBox' }, el('h3', { class: 'good', text: '入れました' }), el('p', { class: 'note', text: P.fmt(items) + ' 品・' + P.fmt(cells) + ' か所の店の数を直しました（だれがいつ直したかは記録に残ります）。' }), el('div', { class: 'acts' }, closeBtn())));
    }).catch(function (e) {
      w.end();
      if (e && e.stop && e.stop.conflict) {
        reread(D.dept).then(function () { S.stage = st; compare((e.stop.conflicts || []).map(function (x) { return x.id; })); st.note = '見比べた後に、ほかの人が直した品がありました。いまの中身で見比べ直したので、もう一度確かめてください。'; C.rerender(); }, function (x) { C.pop(btn, x.message || '読み直せませんでした'); });
      } else if (e && e.stop) C.pop(btn, e.stop.message || '入れられませんでした');
      else if (!C.writeErr(e, '入れられませんでした', function () { apply(D, btn); })) C.pop(btn, (e && e.message) || '入れられませんでした（もう一度押しても、二重には入りません）');
    });
  }

  // =================================================================== ほかの画面から
  /** 計画の表の「店の数」から: その品を開く */
  function go(o) { S.by = 'item'; S.only = 'all'; S.dept = o.dept; S.item[o.dept] = o.id; }
  /** 計画の表で直した行の版をそろえる（割合と手直しは変わっていない＝読み直さない） */
  function bump(id, from, to) { Object.keys(S.data).forEach(function (d) { var D = S.data[d], r = D.rows[id]; if (r) { if (r.ver === from) r.ver = to; } else if (D.none[id] === from) D.none[id] = to; }); }
  function forget() { S.data = Object.create(null); S.loading = Object.create(null); S.stage = null; }
  function sideDept() { S.dept = ''; S.stage = null; }
  root.KeikakuAlloc = { render: render, go: go, bump: bump, forget: forget, sideDept: sideDept, _S: S, _T: function () { return T; } };
})(typeof self !== 'undefined' ? self : this);
