// 計画実行の部屋: 1 候補から選ぶ（cand.js）・ 2 計画を書く ・ 3 段取り表 ・ 管理（管理者だけ）。KeikakuRoom.mount({ api, data, els, now, hooks })
//   JAN の品は全社の1行・インストアの品はエリアごとの1行。分類は POS の候補から自動で入り、不確かな行はバイヤーが一覧から選ぶ（確かめ済み）。
//   画面に入れる字は、すべて textContent・value で入れる（HTML として入れない）。
//   入力は保存ボタンなしの自動保存（手が止まって 0.7 秒・欄を離れたらすぐ・日付と進み具合は選んだらすぐ）。打っている間は表を描き直さない。
//   保存は1件ずつ列に並べて送る（窓口は ScriptLock）。同じ送りは1回だけ効く（opId）。前の値（before）と版で食い違いを止める。
//   だれが何をできるかは窓口が毎回確かめる（画面の読むだけの欄は目印だけ）。
(function (root) {
  'use strict';
  var P = root.PlanCore, SN = root.SearchNorm || null;
  var R = null;

  // ---------------- 小さな道具 ----------------
  function el(tag, a) {
    var e = document.createElement(tag);
    if (a) Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') e.textContent = String(v);
      else if (k === 'class') e.className = v;
      else if (k === 'on') Object.keys(v).forEach(function (ev) { e.addEventListener(ev, v[ev]); });
      else if (k === 'style') Object.keys(v).forEach(function (s) { e.style[s] = v[s]; });
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    });
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function clear(n) { while (n && n.firstChild) n.removeChild(n.firstChild); }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function newOpId() { var a = new Uint8Array(8); crypto.getRandomValues(a); return 'op' + Date.now().toString(36) + Array.prototype.map.call(a, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function userErr(msg) { var e = new Error(msg); e.userMessage = msg; return e; }
  function cleanText(v) { return P.nfkc(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function hm() { var d = new Date(); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  function spinEl() { return el('span', { class: 'spin', 'aria-hidden': 'true' }); }
  /**
   * 待ちを host の中に出す: ミツバチの部品（0.3 秒を超えたらカード・8 秒で「時間がかかっています」）。center＝host の真ん中（読み込みの場所）・ほかは行の中の札（取り込みの段の頭）。
   * 部品が読めない端末では、動く輪＋字。
   */
  function waitIn(host, text, center, long) {   // long＝長い書き込み（取り込み）: 8 秒・30 秒は字だけ（止めない）
    var slow = long ? '時間がかかっています（窓口が書いています。このまま待ってください）…' : null, a30 = '30 秒を超えました。書き終わるまで待っています（途中で止めません）…', t30 = 0;
    if (root.Mitsubachi) {
      var h = root.Mitsubachi.wait(host, { text: text, place: center ? 'center' : 'inline', slowText: slow || undefined });
      if (long) t30 = setTimeout(function () { if (h.sub) h.sub.textContent = a30; }, 30000);
      return { end: function () { clearTimeout(t30); h.end(); } };
    }
    var s = el('span', { class: 'inwait', role: 'status' }, spinEl(), el('span', { text: text }));
    host.appendChild(s);
    var t = setTimeout(function () { s.lastChild.textContent = text + (long ? '（時間がかかっています。このまま待ってください）' : '（時間がかかっています。通信を確かめています）'); }, 8000);
    if (long) t30 = setTimeout(function () { s.lastChild.textContent = text + '（' + a30 + '）'; }, 30000);
    return { end: function () { clearTimeout(t); clearTimeout(t30); if (s.parentNode) s.parentNode.removeChild(s); } };
  }
  /** 押した釦の中に待ちの印（押せなくする） */
  function btnWait(btn, text) {
    var label = btn.textContent; btn.disabled = true; clear(btn); btn.appendChild(spinEl()); btn.appendChild(document.createTextNode(text));
    var t = setTimeout(function () { btn.lastChild.textContent = text + '（時間がかかっています）'; }, 8000);
    return { end: function () { clearTimeout(t); btn.disabled = false; btn.textContent = label; } };
  }
  /** 押した所のすぐ下に字を出す（5 秒） */
  function pop(anchor, msg, good) {
    $$('.pop').forEach(function (x) { x.remove(); });
    if (!anchor || !anchor.getBoundingClientRect) return;
    var r = anchor.getBoundingClientRect();
    var d = el('div', { class: 'pop' + (good ? ' ok' : ''), role: good ? 'status' : 'alert', text: msg });
    d.style.left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - 330)) + 'px';
    d.style.top = (window.scrollY + r.bottom + 4) + 'px';
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 5000);
  }

  // ---------------- データ ----------------
  function meta() { return R.D.meta; }
  function year() { return R.D.meta.year; }
  function me() { return R.D.me; }
  function canWrite(dept) { var m = me(); return !!m.canWrite && m.write.indexOf(dept) >= 0; }
  function deptNames() { return meta().depts.map(function (d) { return d.name; }).filter(function (n) { return me().read.indexOf(n) >= 0; }); }
  /** 最初に開く部門: バイヤーは担当の（1つめの）部門・ほかの人は全部門 */
  function firstDept(d) { var m = d.me, a = m.admin || !m.canWrite ? [] : d.meta.depts.filter(function (x) { return m.write.indexOf(x.name) >= 0; }); return a.length ? a[0].name : '全部門'; }
  function deptColor(n) { return P.DEPT_COLORS[n] || { bg: '#fff', accent: '#94a3b8' }; }
  function inDept(x) { return R.dept === '全部門' || x.dept === R.dept; }
  function writableInView() { return deptNames().filter(function (n) { return (R.dept === '全部門' || R.dept === n) && canWrite(n); }); }
  var UD = { undo: [], redo: [], year: null };                          // 元に戻す・やり直す（段取り表・0.2.7）。年度が替わったら忘れる
  function setData(d) {
    if (UD.year !== d.meta.year) { UD.undo.length = 0; UD.redo.length = 0; UD.year = d.meta.year; }
    R.D = d;
    R.byId = Object.create(null); d.items.forEach(function (it) { R.byId[it.id] = it; });
    R.stepById = Object.create(null); d.steps.forEach(function (s) { R.stepById[s.id] = s; });
    R.deptMeta = Object.create(null); d.meta.depts.forEach(function (x) { R.deptMeta[x.name] = x; });
    if (R.dept !== '全部門' && deptNames().indexOf(R.dept) < 0) R.dept = '全部門';
    if (R.dept === '全部門' && deptNames().length === 1) R.dept = deptNames()[0];
  }

  // ---------------- 保存の表示（右上）と保存の列（1件ずつ送る） ----------------
  var queue = Promise.resolve(), pending = 0, failed = false;
  function saveState(kind, text) {
    var s = R && R.els.save; if (!s) return;
    s.className = 'savest' + (kind ? ' ' + kind : ''); clear(s);
    if (kind === 'busy') s.appendChild(spinEl());
    s.appendChild(document.createTextNode(text));
  }
  /** o.wait＝長い書き込みの字（候補から足す・消す・エリアの組を選ぶ・残す行を選ぶ）: 0.3 秒を超えたら真ん中のカード（上の「保存中」は出さない＝待ちの表示は1つ） */
  function enqueue(fn, o) {
    pending++;
    var w = o && o.wait ? bigWait(o.wait) : null;
    if (!w) saveState('busy', '保存中…');
    var p = queue.then(fn).then(function (r) { if (w) w.end(); failed = !!(r && r.ok === false && !r.conflict); return r; }, function (e) { if (w) w.end(); failed = true; throw e; });
    queue = p.then(done, done);
    function done() { pending--; if (!pending) saveState(failed ? 'ng' : '', failed ? '⚠ 直せなかった所があります' : '✓ 自動保存 ' + hm()); }
    return p;
  }
  /** 画面ぜんたいの待ち（app.js の幕・真ん中のカード）。幕の無いとき（試験の部品だけ）は何も出さない */
  function bigWait(text, long) { return R && R.hooks && R.hooks.wait ? R.hooks.wait(text, long) : { end: function () {}, stage: function () {} }; }
  /**
   * 長い書き込みのエラー: 鍵で断られた（BUSY・書いていない）→「もう一度」（同じ送りの札）。届いたか分からない（つながらない・6 分）→「表を読み直す」
   * （押すたびに入れ替わる操作を、届いたか分からないまま送り直さない）。人が直すエラーは false（呼ぶ側が押した所に出す）
   */
  function writeErr(e, title, again) {
    if (!R.hooks.waitError || !e) return false;
    if (e.code === 'BUSY' && again) { R.hooks.waitError(title, e.message, again, 'もう一度'); return true; }
    if (e.code === 'NET' || e.code === 'TIMEOUT') { R.hooks.waitError(title, e.message, reloadAll, '表を読み直す'); return true; }
    return false;
  }
  /** 計画と候補を読み直して描き直す（書けたかどうかを確かめる） */
  function reloadAll() {
    var w = bigWait('表を読み直しています…', false);
    if (root.KeikakuCand) root.KeikakuCand.forget();
    if (root.KeikakuAlloc) root.KeikakuAlloc.forget();
    return R.api('getPlan', {}).then(function (d) { w.end(); setData(d); render(); }, function (e) { w.end(); if (!writeErr(e, '表を読み直せませんでした')) pop(R.els.save, e.message); });
  }
  function schedule(inp, fn) { clearTimeout(inp._t); R.timers.add(inp); inp._t = setTimeout(function () { R.timers.delete(inp); fn(inp); }, 700); }
  /** 待っている欄を、いますぐ送る（画面を替える・Excel を落とす・上げる前） */
  function flushAll() {
    Array.from(R.timers).forEach(function (inp) { clearTimeout(inp._t); R.timers.delete(inp); if (inp._flush) inp._flush(inp); });
    return queue;
  }
  function unsaved() { return pending > 0 || (R && R.timers.size > 0); }

  // ---------------- 探す（_共通 の探す欄の写し: かな・カナ・ローマ字・漢字の読み・全角半角のゆれを吸収） ----------------
  function keyOf(id, src) {
    var k = R.keys[id];
    if (!k || k.src !== src) { k = R.keys[id] = { src: src, k: SN ? SN.key(src) : null, plain: P.nfkc(src).toLowerCase() }; }
    return k;
  }
  function query() {
    var q = (R.q || '').trim(); var nq = P.nfkc(q).toLowerCase();
    return { q: q, nq: nq, terms: q && SN ? SN.terms(q) : null, digits: /^\d{3,}$/.test(nq) ? nq : null };
  }
  function hitQ(Q, id, src) { if (!Q.q) return true; var k = keyOf(id, src); return Q.terms ? SN.hit(k.k, Q.terms) : k.plain.indexOf(Q.nq) >= 0; }
  /** 品が、いま探している字に当たるか（店への割り振りの画面で使う・計画の表と同じ探し方） */
  var mq = null;
  function matchItem(it) {
    if (!mq || mq.of !== R.q) { mq = query(); mq.of = R.q; }
    return !mq.q || !!(mq.digits && String(it.jan).indexOf(mq.digits) >= 0) || hitQ(mq, it.id, srcText(it));
  }
  function areaOf(it) { return it.area || P.AREA_ALL; }
  function needCheck(it) { return it.catSt === 'check'; }
  /** 惣菜の行で原価（納価）の無い行（番号表・デリカプランナー・POS のどれにも無かった・手でも入れていない） */
  function costDept(d) { return P.COST_DEPTS.indexOf(d) >= 0; }
  function noCost(it) { return costDept(it.dept) && (it.cost === null || it.cost === undefined || it.cost === ''); }
  /** 探される字: 品名・分類・メーカー・規格・番号。全社の1行は、エリアの元の名前と番号も（( ) を外した名前でも、元の名前でも当たる） */
  function srcText(it) { return [it.name, it.cat, it.maker, it.spec, it.jan].concat(it.split ? it.split.a.map(function (p) { return p.name + ' ' + p.code; }) : []).join(' '); }
  function filteredItems() {
    var Q = query(), out = [];
    var one = R.area !== '全部' && R.area !== P.AREA_ALL;          // エリアのチップ: 全社の1行は、そのエリアの分の行（見るだけ）にして出す
    R.splitById = Object.create(null);
    R.D.items.forEach(function (it) {
      if (!inDept(it)) return;
      var x = it;
      if (R.area !== '全部' && areaOf(it) !== R.area) {
        if (!one || areaOf(it) !== P.AREA_ALL || !(x = splitRow(it, R.area))) return;
      }
      if (R.only === 'check' && !needCheck(it)) return;
      if (R.only === 'nocost' && !noCost(it)) return;
      if (Q.q && !(Q.digits && (String(it.jan).indexOf(Q.digits) >= 0 || String(x.jan).indexOf(Q.digits) >= 0)) && !hitQ(Q, it.id, srcText(it))) return;
      if (x !== it) R.splitById[x.id] = x;
      out.push(x);
    });
    return out;
  }
  /**
   * 全社の1行の、そのエリアの分（見るだけの行・0.2.2）。名前と番号はそのエリアの元の物。
   * 月の数は全社の行の数を、前年のエリアの割合で分けた物（P.splitByArea・エリアを足すと全社）。平均売価・納価・ロス率は全社の行と同じ。
   */
  function splitRow(it, area) {
    var sp = it.split; if (!sp || !sp.a) return null;
    var part = sp.a.filter(function (p) { return p.a === area; })[0]; if (!part) return null;
    return { id: it.id + '~' + area, of: it, area: area, dept: it.dept, name: part.name, jan: part.code, cat: it.cat, catCode: it.catCode, catSt: it.catSt, maker: it.maker, spec: it.spec,
      price: it.price, cost: it.cost, loss: it.loss, costSrc: it.costSrc, src: it.src, ver: it.ver,
      months: areaMonths(it, area), ly: it.ly ? P.splitByArea(sp.a, it.ly)[area] : part.ly.slice() };
  }
  /** 全社の1行の、そのエリアの月の数: 店の数の合計（am）。店の割合がまだの月・直した直後で窓口の答えを待っている月は、前年のエリアの割合で分ける */
  function areaMonths(it, area) {
    var by = P.splitByArea(it.split.a, it.months)[area], am = it.am; if (!am) return by;
    return by.map(function (v, m) { var s = 0; Object.keys(am).forEach(function (a) { s += am[a][m] || 0; }); return s === (it.months[m] || 0) ? (am[area] ? am[area][m] || 0 : 0) : v; });
  }
  function rowOf(id) { return R.byId[id] || (R.splitById && R.splitById[id]) || null; }
  /** エリアで名前が違う品: エリアごとの元の名前と番号（吹き出しと、押して出す並び） */
  function namesText(sp) { return sp.a.map(function (p) { return p.a + ': ' + p.name + '（' + p.code + '）'; }).join('／'); }
  function nameDiffTag(it) {
    var p = !!it.split.p, t = p ? 'エリアで中身が違う' : 'エリアで名前が違う';   // p＝エリアで中身が違う品の組（合算を選んだ行・0.2.5）
    return el('button', { type: 'button', class: 'tag namediff' + (p ? ' pairtag' : ''), 'data-help': p ? 'pairDiff' : 'nameDiff', 'data-names': namesText(it.split), 'aria-expanded': 'false', 'aria-label': it.name + ' ' + t + '（押すとエリアごとの元の名前）', text: t });
  }
  function toggleNames(b) {
    var nm = b.closest('td'), box = nm && nm.querySelector('.names'), it = R.byId[b.closest('tr').getAttribute('data-id')];
    if (box) { box.remove(); b.setAttribute('aria-expanded', 'false'); return; }
    if (!it || !it.split) return;
    nm.appendChild(el('span', { class: 'names' }, it.split.a.map(function (p) { return el('span', null, el('span', { class: 'tag area', text: p.a }), p.name, el('span', { class: 'hint', text: '　' + p.code })); })));
    b.setAttribute('aria-expanded', 'true');
  }
  function filteredSteps() {
    var Q = query(); var idx = R.stepFilter === 'month' ? P.stepsThisMonth([], year(), R.now).idx : -1;
    return R.D.steps.filter(function (s) {
      if (!inDept(s)) return false;
      if (idx >= 0) { var mm = P.stepMonths(s, year()); if (mm.prep.indexOf(idx) < 0 && mm.exec.indexOf(idx) < 0) return false; }
      return hitQ(Q, 's' + s.id, [s.name, s.owner, s.memo, s.guide].join(' '));
    });
  }
  /** 探す鍵は、表を出したあと手の空いた間に作っておく（はじめて探すときに待たせない） */
  function warmKeys() {
    if (!SN) return;
    var list = R.D.items.map(function (it) { return [it.id, srcText(it)]; })
      .concat(R.D.steps.map(function (s) { return ['s' + s.id, [s.name, s.owner, s.memo, s.guide].join(' ')]; }));
    var i = 0;
    (function step() { var t0 = performance.now(); while (i < list.length && performance.now() - t0 < 12) { keyOf(list[i][0], list[i][1]); i++; } if (i < list.length) setTimeout(step, 30); })();
  }

  // ---------------- 画面の木・部門・いまの1行 ----------------
  var VIEWS = [
    { id: 'cand', no: '1', name: '候補から選ぶ' },
    { id: 'plan', no: '2', name: '計画を書く' },
    { id: 'steps', no: '3', name: '段取り表' },
    { id: 'alloc', no: '4', name: '店への割り振り' },
    { id: 'prog', no: '5', name: '進み具合', later: true },
    { id: 'admin', no: '管', name: '管理', admin: true }
  ];
  function validView(v) { return VIEWS.some(function (x) { return x.id === v && !x.later && (!x.admin || (R && R.D && me().admin)); }); }
  function renderSide() {
    var t = R.els.tree; clear(t);
    VIEWS.forEach(function (v) {
      if (v.admin && !me().admin) return;
      var on = v.id === R.view;
      var nChk = v.id === 'plan' ? R.D.items.filter(function (it) { return inDept(it) && needCheck(it); }).length : 0;
      t.appendChild(el('a', { href: v.later ? null : '#' + v.id, 'data-view': v.later ? null : v.id, class: (on ? 'on' : '') + (v.later ? ' later' : ''), 'aria-current': on ? 'page' : null, 'aria-disabled': v.later ? 'true' : null, title: v.later ? '次の段（段2）で作ります' : null },
        el('span', { class: 'no', text: v.no }), v.name, on ? el('span', { class: 'here', text: 'いまここ' }) : v.later ? el('span', { class: 'cnt', text: '段2で' }) : nChk ? el('span', { class: 'cnt warn', id: 'sideChk', text: '確かめて ' + nChk }) : null));
    });
    var d = R.els.depts; clear(d);
    var names = deptNames(); var list = names.length > 1 ? ['全部門'].concat(names) : names;
    var src = R.view === 'steps' ? R.D.steps : R.D.items;
    list.forEach(function (n) {
      var on = n === R.dept; var c = deptColor(n);
      var no = el('span', { class: 'no', text: n === '全部門' ? '全' : n.charAt(0) });
      if (n !== '全部門') { no.style.background = c.bg; no.style.color = c.accent; }
      var cnt = n === '全部門' ? src.length : src.filter(function (x) { return x.dept === n; }).length;
      d.appendChild(el('a', { href: '#', 'data-dept': n, class: on ? 'on' : null, 'aria-current': on ? 'true' : null }, no, n, !me().admin && n !== '全部門' && canWrite(n) ? el('span', { class: 'tag mine', text: '担当' }) : null, el('span', { class: 'cnt', text: String(cnt) })));
    });
  }
  function renderNow() {
    var box = R.els.now; clear(box); box.hidden = false;
    var y = year(); var ph = P.phaseOf(y, R.now);
    var steps = R.D.steps.filter(inDept);
    var tm = P.stepsThisMonth(steps, y, R.now);
    var pill = { before: '年度の前', prep: '1〜3月', ops: '年度の中', after: '期間の後' }[ph.kind];
    box.appendChild(el('span', { class: 'ph' }, el('span', { class: 'pill ' + ph.kind, text: pill }), ph.text));
    var nChk = R.D.items.filter(function (it) { return inDept(it) && needCheck(it); }).length;
    if (nChk) box.appendChild(el('button', { type: 'button', class: 'tile warn', id: 'nowChk', title: '分類を自動で入れられなかった・分かれる行。一覧から選ぶと確かめ済み' }, '分類の確かめて', el('b', { text: String(nChk) }), '行'));
    if (tm.idx < 0) return;
    var tot = tm.done + tm.remain;
    var bar = el('span', { class: 'bar', 'aria-hidden': 'true' }, el('i')); bar.firstChild.style.width = (tot ? Math.round(tm.done / tot * 100) : 0) + '%';
    box.appendChild(el('span', { class: 'tile', id: 'nowSteps' }, tm.label + 'の段取り' + (R.dept !== '全部門' ? '（' + R.dept + '）' : ''), ' 済み', el('b', { class: 'done', text: String(tm.done) }), '残り', el('b', { text: String(tm.remain) }), bar));
    box.appendChild(el('button', { type: 'button', class: 'btn sm', id: 'nowGo', text: '今月の段取りを見る' }));
  }
  function setYearHead() { var y = year(); R.els.year.textContent = meta().label + '（' + y + '/1〜' + (y + 1) + '/3）'; R.els.year.title = y + '年1月〜' + (y + 1) + '年3月（1〜3月＋年度の4月〜翌3月）'; }

  // ---------------- 画面の切り替え・戻る・TOP ----------------
  function go(view, o) {
    o = o || {};
    if (!validView(view)) view = 'plan';
    flushAll();
    var st = history.state || {}; var d = st.d || 0;
    if (view !== R.view) history.pushState({ v: view, d: d + 1 }, '', '#' + view);
    R.view = view; render(); window.scrollTo(0, 0); navState();
  }
  function navState() {
    var st = history.state || {};
    R.els.back.disabled = !(st.d > 0);
    R.els.backText.textContent = st.fg ? ' 利用ガイドに戻る' : ' ひとつ前に戻る';
    R.els.back.setAttribute('aria-label', st.fg ? '利用ガイドに戻る' : 'ひとつ前に戻る');
  }
  function onPop(e) {
    var st = e.state;
    var v = st && st.v ? st.v : (location.hash || '').slice(1);
    flushAll();
    if (!validView(v)) v = 'plan';
    if (v !== R.view) { R.view = v; render(); }
    navState();
    if (st && st.g && R.hooks.openGuide) {
      var g = st.g, gs = st.gs; var rest = Object.assign({}, st); delete rest.g; delete rest.gs;
      history.replaceState(rest, '', location.hash);
      R.hooks.openGuide(g, gs);
    }
  }
  /** 利用ガイドから、その画面のその場所へ（着いた所を光らせる・「利用ガイドに戻る」で元の節へ） */
  function jump(target, guideSec, guideScroll) {
    flushAll();
    var st = history.state || { v: R.view, d: 0 };
    var fromGuide = guideSec !== null;   // null＝画面の中の釦から（戻る釦は「ひとつ前に戻る」のまま）
    if (fromGuide) history.replaceState(Object.assign({}, st, { g: guideSec, gs: guideScroll }), '', location.hash);
    var view = { plan: 'plan', xout: 'plan', xin: 'plan', check: 'plan', steps: 'steps', admin: 'admin', upload: 'admin', cand: 'cand', mis: 'cand', fix: 'cand', link: 'cand', alloc: 'alloc', axout: 'alloc', axin: 'alloc', now: R.view === 'admin' ? 'plan' : R.view }[target] || 'plan';
    if (!validView(view)) view = 'plan';
    if (view === 'cand' && root.KeikakuCand) root.KeikakuCand.go({ cand: 'list', mis: 'mis', fix: 'fix', link: 'link' }[target]);
    if (target === 'check') R.only = 'check';
    history.pushState(fromGuide ? { v: view, d: (st.d || 0) + 1, fg: 1 } : { v: view, d: (st.d || 0) + 1 }, '', '#' + view);
    R.view = view; render(); navState();
    var t = target === 'xout' ? $('#xOut') : target === 'xin' ? $('#xInL') : target === 'now' ? R.els.now : target === 'upload' ? $('#admCand') : view === 'alloc' ? ($(target === 'axout' ? '#axOut' : target === 'axin' ? '#axInL' : '#alTools') || $('#alTools') || R.el) : view === 'cand' ? ($('#candBody') || R.el) : ($('.tbl-wrap', R.el) || R.el);
    if (!t) return;
    window.scrollTo(0, Math.max(0, t.getBoundingClientRect().top + window.scrollY - 140));
    t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
    setTimeout(function () { t.classList.remove('flash'); }, 10500);
  }
  function toTop() { window.scrollTo(0, 0); $$('.tbl-wrap', R.el).forEach(function (w) { w.scrollTop = 0; }); }

  function render() {
    $$('.pop').forEach(function (x) { x.remove(); });
    R.token++; if (root.KeikakuHelp) root.KeikakuHelp.hide(); if (root.PopWin) root.PopWin.close();
    renderSide(); renderNow(); setYearHead();
    clear(R.el);
    if (R.view === 'steps') renderSteps(); else if (R.view === 'admin') renderAdmin(); else if (R.view === 'cand') renderCand(); else if (R.view === 'alloc') renderAlloc(); else renderPlan();
  }
  // =================================================================== 1. 候補から選ぶ（中身は cand.js）
  /** cand.js に渡す道具（同じ物を1回だけ作る） */
  function ctx() {
    if (R.ctx) return R.ctx;
    R.ctx = {
      el: el, clear: clear, pop: pop, waitIn: waitIn, btnWait: btnWait, bigWait: bigWait, writeErr: writeErr, newOpId: newOpId, enqueue: enqueue, stamp: stamp, jump: function (to) { jump(to, null); },
      api: function (a, b) { return R.api(a, b); }, token: function () { return R.token; },
      meta: meta, me: me, year: year, deptNames: deptNames, canWrite: canWrite,
      dept: function () { return R.dept; }, q: function () { return R.q; }, items: function () { return R.D.items; },
      setItems: function (items) { R.D.items = items; setData(R.D); renderSide(); renderNow(); },
      mergeItems: function (items) { items.forEach(function (x) { var it = R.byId[x.id]; if (it) Object.assign(it, x); }); renderSide(); },
      rerender: function () { render(); },
      done: function () { R.renderDone = true; if (R.hooks.onRendered) R.hooks.onRendered(R.view); },
      perf: function (k, ms) { R.perf[k] = ms; },
      schedule: schedule, drop: function (inp) { clearTimeout(inp._t); R.timers.delete(inp); }, flush: flushAll, renderRows: renderRows, monthTop: monthTop, match: matchItem,
      item: function (id) { return R.byId[id] || null; }, side: function () { renderSide(); renderNow(); },
      lastFix: function (b) { R.lastFix = b; },
      reload: function () { return R.api('getPlan', {}).then(function (fresh) { setData(fresh); renderSide(); renderNow(); }); }
    };
    return R.ctx;
  }
  function renderAlloc() {
    if (!root.KeikakuAlloc) { R.el.appendChild(el('p', { class: 'bad', text: '店への割り振りの画面を読めませんでした。読み込み直してください。' })); return; }
    R.renderDone = false;
    root.KeikakuAlloc.render(R.el, ctx());
  }
  function renderCand() {
    if (!root.KeikakuCand) { R.el.appendChild(el('p', { class: 'bad', text: '候補の画面を読めませんでした。読み込み直してください。' })); return; }
    R.renderDone = false;
    root.KeikakuCand.render(R.el, ctx());
  }
  /** 行が多い表は、見える上の 60 行をすぐ描き、残りは 150 行ずつ次の手番で足す（描き直しが来たらやめる） */
  function renderRows(tb, list, build, after) {
    var tok = R.token, i = 0;
    R.renderDone = false;
    function step(n) {
      if (tok !== R.token) return;
      var frag = document.createDocumentFragment();
      for (var k = 0; k < n && i < list.length; k++, i++) frag.appendChild(build(list[i]));
      tb.appendChild(frag);
      if (i < list.length) { tb.setAttribute('aria-busy', 'true'); setTimeout(function () { step(100); }, 0); return; }
      tb.removeAttribute('aria-busy');
      if (after) after();
      R.renderDone = true;
      if (!R.warmed) { R.warmed = true; setTimeout(function () { getTemplate().catch(function () { /* 落とすときに、もう一度読む */ }); warmKeys(); }, 1500); }
      if (R.hooks.onRendered) R.hooks.onRendered(R.view);
    }
    step(25);                                        // 見える所の行を先に（残りは次の手番で）
  }
  function hintText(n, unit) {
    return meta().label + '・' + (R.dept === '全部門' ? '全部門' : R.dept) + '・' + n + ' ' + unit + (R.q ? '（「' + R.q + '」で探した）' : '') + ((R.dept === '全部門' ? me().canWrite : canWrite(R.dept)) ? '' : '・見るだけ');
  }
  function fileButtons() {
    var out = [el('button', { type: 'button', class: 'btn', id: 'xOut', text: 'Excel を落とす', title: 'いまの中身の入った Excel（計画と段取りの2枚）' })];
    if (me().canWrite) out.push(el('label', { class: 'btn', id: 'xInL', tabindex: '0', role: 'button', title: '書いた Excel を選ぶと、すぐ下に見比べが出ます（まだ入りません）' }, 'Excel を上げる', el('input', { type: 'file', id: 'xIn', accept: '.xlsx', hidden: true })));
    return out;
  }
  function bindFileButtons() {
    var xo = $('#xOut'); if (xo) xo.addEventListener('click', exportExcel);
    var xi = $('#xIn'), xl = $('#xInL');
    if (xi) xi.addEventListener('change', function () { var f = xi.files && xi.files[0]; xi.value = ''; if (f) upload(f); });
    if (xl) xl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); xi.click(); } });
  }

  // =================================================================== 2. 計画を書く
  var TEXTF = { name: 1, cat: 1, maker: 1, spec: 1 };
  function valOf(it, f) { return /^m\d+$/.test(f) ? (it.months[Number(f.slice(1))] || 0) : (it[f] === undefined ? null : it[f]); }
  function setValOf(it, f, v) { if (/^m\d+$/.test(f)) it.months[Number(f.slice(1))] = v; else it[f] = v; }
  function sameV(a, b) { a = a === '' || a === undefined ? null : a; b = b === '' || b === undefined ? null : b; return a === b || (a !== null && b !== null && String(a) === String(b)); }
  function showV(f, v) {
    if (TEXTF[f]) return v === null || v === undefined ? '' : String(v);
    if (f === 'loss') return v === null || v === undefined ? '' : String(v);
    if (f === 'price' || f === 'cost') return v === null || v === undefined ? '' : P.fmt(v);
    return v ? P.fmt(v) : '';
  }
  function fieldLabel(f) { return /^m\d+$/.test(f) ? P.PERIOD[Number(f.slice(1))].label : ({ name: '品名', cat: '分類', maker: 'メーカー', spec: '規格', price: '平均売価', cost: '納価', loss: 'ロス率' })[f]; }

  function renderPlan() {
    var list = filteredItems(); R.shown = list;
    var w = me().canWrite;
    R.el.appendChild(el('div', { class: 'tools' }, el('h2', { text: '2. 計画を書く' }), el('span', { class: 'hint', id: 'planHint', text: hintText(list.length, '品') }), el('span', { class: 'sp' }), fileButtons()));
    R.el.appendChild(planChips());
    R.el.appendChild(el('div', { class: 'legend' },
      el('span', { text: '計は2つ: 1〜3月の計・年度の計（4〜翌3月）。売上・粗利は年度の12か月・金額は千円' }),
      el('span', null, el('span', { class: 'sw loss' }), '生鮮でロス率が空'),
      el('span', null, el('span', { class: 'badge chk', text: '確かめて' }), '分類を一覧から選ぶ'),
      el('span', { text: '見出しを押すと、何を書くかが出ます' }),
      w ? el('span', { text: '手を止めると自動保存・Enter で下の行へ' }) : null,
      list.some(function (x) { return x.of; }) ? el('span', null, el('span', { class: 'tag split', text: '全社の行の' + R.area + 'の分' }), R.area + 'の店の分を足した数（見るだけ・書くのは「全社」）') : null));
    var pp = pairPanel(); if (pp) R.el.appendChild(pp);
    R.stageEl = el('div', { id: 'stage' }); R.el.appendChild(R.stageEl);
    var table = el('table', { class: 'g', id: 'tPlan' });
    table.appendChild(planHead(w));
    var tb = el('tbody'); table.appendChild(tb);
    R.el.appendChild(el('div', { class: 'tbl-wrap', id: 'planWrap' }, table));
    var blankDepts = writableInView();
    if (!list.length && !blankDepts.length) R.el.appendChild(el('p', { class: 'empty', text: R.q ? '当てはまる単品がありません。探す字を消すか、部門を「全部門」にしてください。' : 'まだ単品がありません。' }));
    bindFileButtons();
    bindPlanTable(tb);
    R.rowTpl = planRowTpl(w);
    renderRows(tb, list, planRow, function () { if (blankDepts.length) tb.appendChild(blankPlanRow(blankDepts)); updateTotals(); });
    updateTotals();
    if (R.stage) showStage();
  }
  /** エリアと「分類の確かめて」で絞る（エリアは候補を取り込んだときだけ出す） */
  function planChips() {
    var areas = meta().areas || [];
    var nChk = R.D.items.filter(function (it) { return inDept(it) && needCheck(it); }).length;
    if (R.area !== '全部' && R.area !== P.AREA_ALL && areas.indexOf(R.area) < 0) R.area = '全部';
    var row = el('div', { class: 'chips', id: 'planChips', role: 'group', 'aria-label': '出す行' });
    if (areas.length) {
      row.appendChild(el('span', { class: 'hint', 'data-help': 'area', text: 'エリア' }));
      ['全部', P.AREA_ALL].concat(areas).forEach(function (a) {
        row.appendChild(el('button', { type: 'button', class: 'chip' + (R.area === a ? ' on' : ''), 'aria-pressed': String(R.area === a), 'data-area': a, text: a }));
      });
    }
    row.appendChild(el('span', { class: 'hint', text: '絞る' }));
    var nNo = R.D.items.filter(function (it) { return inDept(it) && noCost(it); }).length, hasSz = R.D.items.some(function (it) { return inDept(it) && costDept(it.dept); });
    if (R.only === 'nocost' && !nNo) R.only = 'all';
    var onlys = [['all', '全部'], ['check', '確かめて ' + nChk]];
    if (hasSz) onlys.push(['nocost', '原価の無い品 ' + nNo + ' 品']);
    onlys.forEach(function (x) {
      row.appendChild(el('button', { type: 'button', class: 'chip' + (R.only === x[0] ? ' on' : '') + ((x[0] === 'check' && nChk) || (x[0] === 'nocost' && nNo) ? ' warn' : ''), 'aria-pressed': String(R.only === x[0]), 'data-only': x[0], 'data-help': x[0] === 'nocost' ? 'cCost' : null, text: x[1] }));
    });
    row.addEventListener('click', function (e) {
      var b = e.target.closest('button.chip'); if (!b) return;
      flushAll();
      if (b.hasAttribute('data-area')) R.area = b.getAttribute('data-area'); else R.only = b.getAttribute('data-only');
      render();
    });
    return row;
  }
  /** 名前もコードも同じ品（全社の1行にまとめた品）で、エリアの行が2つ以上ある組（0.2.0 で両方のエリアに数を入れていた品） */
  function pairGroups() {
    var g = Object.create(null), order = [];
    R.D.items.forEach(function (it) {
      if (!inDept(it) || !/^S[0-9a-f]{12}$/.test(it.src || '') || areaOf(it) === P.AREA_ALL) return;
      if (!g[it.src]) { g[it.src] = []; order.push(it.src); }
      g[it.src].push(it);
    });
    return order.map(function (k) { return g[k]; }).filter(function (x) { return x.length >= 2; });
  }
  /** 見比べる → 残す方を選ぶ（2回押す）→ 窓口が全社の1行にし、ほかの行を消す（記録に残る） */
  function pairPanel() {
    var gs = pairGroups(); if (!gs.length) return null;
    var box = el('details', { class: 'pairs', id: 'planPairs', open: '' }, el('summary', { 'data-help': 'pair' }, 'エリアの行が2つある品 ', el('b', { text: String(gs.length) }), ' 品', el('span', { class: 'hint', text: '　名前もコードも同じ品は全社の1行にします。見比べて、残す方を選んでください。' })));
    gs.forEach(function (rows) {
      var w = canWrite(rows[0].dept), tb = el('tbody');
      rows.forEach(function (it) {
        var c = P.calc(it);
        tb.appendChild(el('tr', { 'data-pid': it.id },
          el('td', { class: 'stick l' }, el('span', { class: 'tag area', text: areaOf(it) })),
          el('td', { class: 'num', text: P.fmt(c.jm) }), el('td', { class: 'num', text: P.fmt(c.qty) }), el('td', { class: 'num', text: c.sales === null ? '' : P.kyen(c.sales) }),
          el('td', { class: 'num', text: it.price === null || it.price === undefined ? '' : P.fmt(it.price) }), el('td', { class: 'num', text: it.cost === null || it.cost === undefined ? '' : P.fmt(it.cost) }),
          el('td', { class: 'l', text: it.at ? it.at.slice(5, 16) : '' }),
          el('td', null, w ? el('button', { type: 'button', class: 'btn sm keep', 'data-keep': it.id, 'aria-label': it.name + '（' + areaOf(it) + '）を全社の1行に残す', text: 'こちらを残す' }) : null)));
      });
      box.appendChild(el('div', { class: 'pair', 'data-src': rows[0].src },
        el('p', { class: 'pn' }, el('b', { text: rows[0].name }), el('span', { class: 'hint', text: '　' + rows[0].dept + '・' + rows[0].jan })),
        el('div', { class: 'tbl-wrap' }, el('table', { class: 'g' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: 'エリア' }), th2('1〜3月の計', '数量'), th2('年度の計', '4〜翌3月'), th2('売上計画', '千円'), th2('平均売価', '円'), th2('納価', '円'), el('th', { class: 'l', text: '直した時刻' }), el('th', { text: '残す' }))), tb))));
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button.keep'); if (!b || b.disabled) return;
      if (!b.classList.contains('arm')) {
        $$('button.keep.arm', box).forEach(function (x) { x.classList.remove('arm'); x.textContent = 'こちらを残す'; });
        b.classList.add('arm'); b.textContent = 'もう一度押すと残す（ほかの行は消す）'; return;
      }
      keepPair(b);
    });
    return box;
  }
  function keepPair(b) {
    var id = b.getAttribute('data-keep'), it = R.byId[id]; if (!it) return;
    var vers = {}; R.D.items.forEach(function (x) { if (x.src === it.src && areaOf(x) !== P.AREA_ALL) vers[x.id] = x.ver; });
    var name = it.name, op = newOpId();
    b.disabled = true;
    flushAll();
    enqueue(function () { return R.api('keepRow', { dept: it.dept, key: it.src, keep: id, vers: vers, opId: op }); }, { wait: name + ' を全社の1行に残しています…' }).then(function (res) {
      if (res && res.items) { R.D.items = res.items; setData(R.D); }
      render();
      var at = $('#planPairs') || $('#planHint');
      if (res && res.ok) pop(at, name + ' を全社の1行に残しました（もう1行は消しました・変えた記録に残ります）。', true);
      else pop(at, (res && res.message) || '残せませんでした。');
    }, function (e) { b.disabled = false; if (!writeErr(e, '残せませんでした', function () { keepPair(b); })) pop(b, e.message || '残せませんでした。'); });
  }
  /** 月の見出しの上の小さい字: 1月に年・4月に「年度」・翌1〜3月に「翌」 */
  function monthTop(i) { return i === 0 ? year() + '年' : i === P.OPS_FROM ? '年度' : i >= 12 ? '翌' : '\u00a0'; }
  function th2(a, b, cls, help) { return el('th', { class: cls || null, 'data-help': help || null }, a, b ? el('span', { class: 'unit', text: b }) : null); }
  function planHead(w) {
    var thead = el('thead'); var tr = el('tr', { class: 'hd' });
    tr.appendChild(el('th', { class: 'stick l', 'data-help': 'name' }, '品名', el('span', { class: 'unit', text: '部門・エリア・番号・規格' })));
    tr.appendChild(th2('平均売価', '円', null, 'price')); tr.appendChild(th2('納価', '円', null, 'cost')); tr.appendChild(th2('ロス率', '%', null, 'loss'));
    P.PERIOD.forEach(function (p, i) { tr.appendChild(el('th', { class: i === P.OPS_FROM ? 'fy' : null, 'data-help': i < P.OPS_FROM ? 'prep' : 'm' }, el('span', { class: 'sm', text: monthTop(i) }), p.m + '月')); });
    tr.appendChild(th2('1〜3月の計', '数量', 'fy', 'jm')); tr.appendChild(th2('年度の計', '4〜翌3月', null, 'qty')); tr.appendChild(th2('売上計画', '千円', null, 'sales')); tr.appendChild(th2('粗利計画', '千円', null, 'gross'));
    tr.appendChild(el('th', { 'data-help': 'cat', text: '分類' })); tr.appendChild(el('th', { 'data-help': 'maker', text: 'メーカー' })); tr.appendChild(el('th', { 'data-help': 'spec', text: '規格' }));
    if (w) tr.appendChild(el('th', { 'data-help': 'rm', text: '消す' }));
    thead.appendChild(tr);
    var tot = el('tr', { class: 'tot' });
    tot.appendChild(el('th', { class: 'stick l', id: 'totName', text: '計' }));
    tot.appendChild(el('th')); tot.appendChild(el('th')); tot.appendChild(el('th'));
    for (var m = 0; m < P.NM; m++) tot.appendChild(el('th', { class: 'num' + (m === P.OPS_FROM ? ' fy' : ''), 'data-t': 'm' + m }));
    tot.appendChild(el('th', { class: 'num fy', 'data-t': 'jm' })); tot.appendChild(el('th', { class: 'num', 'data-t': 'qty' })); tot.appendChild(el('th', { class: 'num', 'data-t': 'sales' })); tot.appendChild(el('th', { class: 'num', 'data-t': 'gross' }));
    tot.appendChild(el('th')); tot.appendChild(el('th')); tot.appendChild(el('th'));
    if (w) tot.appendChild(el('th'));
    thead.appendChild(tot);
    return thead;
  }
  /** 行の形を1回だけ作り、行ごとに写して値を入れる（描く速さ）。欄の td に data-help（押す・キーで入ると、何を書くかが出る） */
  function planRowTpl(w) {
    var tr = el('tr');
    tr.appendChild(el('td', { class: 'stick nm l', 'data-help': 'name' }));
    ['price', 'cost', 'loss'].forEach(function (f) { tr.appendChild(el('td', { 'data-help': f }, el('input', { class: 'n', 'data-f': f, inputmode: f === 'loss' ? 'decimal' : 'numeric', autocomplete: 'off' }))); });
    for (var m = 0; m < P.NM; m++) tr.appendChild(el('td', { class: m === P.OPS_FROM ? 'fy' : null, 'data-help': m < P.OPS_FROM ? 'prep' : 'm' }, el('input', { class: 'n', 'data-f': 'm' + m, inputmode: 'numeric', autocomplete: 'off' })));
    tr.appendChild(el('td', { class: 'num fy', 'data-k': 'jm', 'data-help': 'jm' })); tr.appendChild(el('td', { class: 'num', 'data-k': 'qty', 'data-help': 'qty' })); tr.appendChild(el('td', { class: 'num', 'data-k': 'sales', 'data-help': 'sales' })); tr.appendChild(el('td', { class: 'num', 'data-k': 'gross', 'data-help': 'gross' }));
    tr.appendChild(el('td', { class: 'l cat', 'data-help': 'cat' }));
    ['maker', 'spec'].forEach(function (f) { tr.appendChild(el('td', { class: 'l', 'data-help': f }, el('input', { class: 't', 'data-f': f, autocomplete: 'off' }))); });
    if (w) tr.appendChild(el('td', { class: 'l', 'data-help': 'rm' }, el('button', { type: 'button', class: 'rm', text: '消す' })));
    return tr;
  }
  function planRow(it) {
    if (it.of) return splitPlanRow(it);
    var tr = R.rowTpl.cloneNode(true); var w = canWrite(it.dept);
    tr.setAttribute('data-id', it.id);
    var nm = tr.firstChild; nm.style.borderLeft = '5px solid ' + deptColor(it.dept).accent;
    if (w) { var ni = el('input', { class: 't', 'data-f': 'name', autocomplete: 'off', 'aria-label': '品名', value: it.name }); ni._o = it.name; nm.appendChild(ni); }
    else nm.appendChild(el('b', { text: it.name }));
    nm.appendChild(el('span', { class: 'sub' }, it.dept + '・', areaOf(it) !== P.AREA_ALL ? el('span', { class: 'tag area', 'data-help': 'area', text: areaOf(it) }) : null, el('span', { 'data-help': 'jan', text: it.jan }), it.spec ? '・' + it.spec : null, it.split && it.split.d ? nameDiffTag(it) : null, storeTag(it)));
    catCell(tr.querySelector('td.cat'), it, w);
    var ins = tr.getElementsByTagName('input');
    for (var i = 0; i < ins.length; i++) {
      var inp = ins[i], f = inp.getAttribute('data-f');
      if (f === 'name') continue;
      var s = showV(f, valOf(it, f)); inp.value = s; inp._o = s;
      inp.setAttribute('aria-label', it.name + ' ' + fieldLabel(f));
      if (!w) inp.readOnly = true;
    }
    if (!w) { var rb = tr.querySelector('button.rm'); if (rb) rb.remove(); }
    refreshRow(tr, it);
    return tr;
  }
  /** その品の店の数へ（手で直した店の数があれば、その数も）。店の割合が入っている部門だけ */
  function storeTag(it) {
    var c = meta().cand; if (!c || !c[it.dept] || !c[it.dept].st) return null;
    return el('button', { type: 'button', class: 'tag tostore' + (it.stN ? ' fx' : ''), 'aria-label': it.name + ' の店の数を開く' + (it.stN ? '（手で直した数 ' + it.stN + ' か所）' : ''), text: it.stN ? '店の数・手 ' + it.stN + ' ›' : '店の数 ›' });
  }
  /** 全社の1行のエリアの分の行（見るだけ: 欄は書けない・消す無し）。数は全社の行で書く */
  function splitPlanRow(x) {
    var tr = R.rowTpl.cloneNode(true);
    tr.setAttribute('data-id', x.id); tr.className = 'split';
    var nm = tr.firstChild; nm.style.borderLeft = '5px solid ' + deptColor(x.dept).accent;
    nm.appendChild(el('b', { text: x.name }));
    nm.appendChild(el('span', { class: 'sub' }, x.dept + '・', el('span', { class: 'tag area', 'data-help': 'area', text: x.area }), el('span', { 'data-help': 'jan', text: x.jan }), x.spec ? '・' + x.spec : null,
      el('span', { class: 'tag split', 'data-help': 'split', text: '全社の行の' + x.area + 'の分' })));
    var ct = tr.querySelector('td.cat'); clear(ct); ct.appendChild(el('span', { text: catLabel(x) }));
    var ins = tr.getElementsByTagName('input');
    for (var i = 0; i < ins.length; i++) {
      var inp = ins[i], f = inp.getAttribute('data-f');
      inp.value = showV(f, valOf(x, f)); inp.readOnly = true; inp.tabIndex = -1;
      inp.setAttribute('aria-label', x.name + ' ' + fieldLabel(f) + '（' + x.area + 'の分・見るだけ）');
    }
    var rb = tr.querySelector('button.rm'); if (rb) rb.remove();
    refreshRow(tr, x);
    return tr;
  }
  // ---- 分類: 候補を取り込んだ部門は一覧から選ぶ（自動で入る・確かめては選ぶと確かめ済み）。取り込む前の部門は字のまま ----
  function hasClasses(dept) { var c = meta().classes; return !!(c && c[dept] && c[dept].length); }
  function catLabel(it) { return it.catCode ? it.catCode + ' ' + it.cat : (it.cat || ''); }
  function catCell(td, it, w) {
    clear(td);
    if (!hasClasses(it.dept)) {
      td.setAttribute('data-help', 'catText');
      var inp = el('input', { class: 't', 'data-f': 'cat', autocomplete: 'off' }); inp.value = it.cat || ''; inp._o = inp.value;
      td.appendChild(inp); return;
    }
    td.setAttribute('data-help', 'cat');
    var chk = needCheck(it), lab = catLabel(it);
    if (w) td.appendChild(el('button', { type: 'button', class: 'catb' + (chk ? ' chk' : ''), 'aria-label': it.name + ' 分類（いま: ' + (lab || 'まだ') + (chk ? '・確かめて' : '') + '）。押すと一覧から選ぶ', text: lab || '選ぶ' }));
    else td.appendChild(el('span', { text: lab }));
    if (chk) td.appendChild(el('span', { class: 'badge chk', text: '確かめて' }));
    if (chk && w && it.catCode) td.appendChild(el('button', { type: 'button', class: 'catok', 'aria-label': it.name + ' の分類は ' + lab + ' で合っている', text: '✓ 合っている' }));
    else if (it.catSt === 'auto') td.appendChild(el('span', { class: 'tag auto', text: '自動' }));
  }
  function openCat(btn) {
    var td = btn.closest('td'), tr = td.parentNode, it = R.byId[tr.dataset.id]; if (!it) return;
    var cls = meta().classes[it.dept] || [];
    var sel = el('select', { class: 'catsel', 'aria-label': it.name + ' 分類を選ぶ' }, it.catCode ? null : el('option', { value: '', text: '選ぶ…' }), cls.map(function (c) { return el('option', { value: c.code, text: c.code + ' ' + c.name }); }));
    sel.value = it.catCode || '';
    clear(td); td.appendChild(sel); sel.focus();
    var done = false;
    function commit(refocus) {
      if (done) return; done = true; clearTimeout(sel._t);
      if (sel._ch && sel.value) sendCat(it, tr, sel.value); else catCell(td, it, true);
      if (refocus) { var b = td.querySelector('button.catb'); if (b) b.focus(); }
    }
    var byKey = false;   // 矢印で動かしている間は送らない（手で選んだときはすぐ）
    sel.addEventListener('change', function () { sel._ch = true; clearTimeout(sel._t); if (!byKey) { commit(true); return; } sel._t = setTimeout(function () { commit(document.activeElement === sel); }, 600); });
    sel.addEventListener('blur', function () { commit(false); });
    sel.addEventListener('keydown', function (e) {
      if (/^(Arrow|Page|Home|End)/.test(e.key) || e.key.length === 1) byKey = true;
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done = true; clearTimeout(sel._t); catCell(td, it, true); var b = td.querySelector('button.catb'); if (b) b.focus(); }
    });
  }
  /** 分類を選ぶ（同じ分類を選ぶ＝自動の見立てで合っている）。先に画面を変え、窓口の答えで直す */
  function sendCat(it, tr, code) {
    var td = tr.querySelector('td.cat'), t0 = performance.now();
    var before = it.catCode || '', prev = { cat: it.cat, catCode: it.catCode, catSt: it.catSt };
    var hit = (meta().classes[it.dept] || []).filter(function (c) { return c.code === code; })[0];
    it.catCode = code; if (hit) it.cat = hit.name; it.catSt = 'ok'; catCell(td, it, true); afterCat();
    enqueue(function () { return R.api('setCat', { id: it.id, code: code, before: before, opId: newOpId() }); }).then(function (r) {
      if (r && r.ok) { if (root.KeikakuAlloc) root.KeikakuAlloc.bump(it.id, it.ver, r.item.ver); Object.assign(it, r.item); R.perf.setCat = performance.now() - t0; }
      else if (r && r.conflict) { Object.assign(it, r.item); pop(td, r.message); }
      else { Object.assign(it, prev); pop(td, (r && r.message) || '選べませんでした'); }
      if (td.isConnected && !td.querySelector('select')) catCell(td, it, true);
      afterCat();
    }, function (e) { Object.assign(it, prev); if (td.isConnected && !td.querySelector('select')) catCell(td, it, true); afterCat(); pop(td, e.message || '選べませんでした'); });
  }
  function afterCat() {
    renderSide(); renderNow();
    var n = R.D.items.filter(function (x) { return inDept(x) && needCheck(x); }).length;
    var b = $('#planChips button[data-only="check"]'); if (b) { b.textContent = '確かめて ' + n; b.classList.toggle('warn', n > 0); }
  }
  /** 欄の説明に足す1行（前年の同じ月・分類のいきさつ） */
  function helpExtra(node, key) {
    if (!R || !node.closest) return null;
    if (key === 'nameDiff') return node.getAttribute('data-names') || null;
    var tr = node.closest('tr[data-id]'), it = tr && rowOf(tr.getAttribute('data-id'));
    if (!it) return null;
    if (key === 'split' && it.of) return '全社の行: ' + it.of.name + '（' + it.of.jan + '）';
    if (key === 'm') {
      var inp = node.querySelector ? node.querySelector('input[data-f]') : null; var m = inp ? Number(inp.getAttribute('data-f').slice(1)) : -1;
      if (m >= 0 && it.ly) return '前年の同じ月（POS' + (it.of ? '・' + it.area : '') + '）: ' + P.fmt(it.ly[m] || 0) + '（' + P.PERIOD[m].label + '）';
      return null;
    }
    if (key === 'cat' && it.catSt) return 'この行: ' + ({ auto: '自動で入れた', check: '確かめて（一覧から選ぶ）', ok: '確かめ済み' }[it.catSt] || '') + (it.catAt ? '・' + it.catAt.slice(5, 16) : '') + (it.catBy ? '・' + it.catBy : '');
    if (key === 'name' && it.src) return '候補（前年の POS）から足した品';
    return null;
  }
  function refreshRow(tr, it) {
    var c = P.calc(it);
    var q = tr.querySelector('td[data-k="qty"]'), s = tr.querySelector('td[data-k="sales"]'), g = tr.querySelector('td[data-k="gross"]');
    tr.querySelector('td[data-k="jm"]').textContent = P.fmt(c.jm);
    if (costDept(it.dept)) costNote(tr, it);
    q.textContent = P.fmt(c.qty); s.textContent = c.sales === null ? '' : P.kyen(c.sales); g.textContent = c.gross === null ? '' : P.kyen(c.gross);
    g.className = 'num' + (c.gross !== null && c.gross < 0 ? ' bad' : '');
    var li = tr.querySelector('input[data-f="loss"]');
    if (li) li.parentNode.classList.toggle('lossng', P.lossMissing(it, R.deptMeta[it.dept] && R.deptMeta[it.dept].fresh));
  }
  /** 惣菜の行: 納価の下に 値入率・原価の元（番号表・デリカプランナー・POS・手）。無ければ「原価なし」 */
  function costNote(tr, it) {
    var td = tr.querySelector('input[data-f="cost"]'); td = td && td.parentNode; if (!td) return;
    var sp = td.querySelector('.csrc'); if (!sp) { sp = el('span', { class: 'csrc', 'data-help': 'cCost' }); td.appendChild(sp); }
    var none = noCost(it);
    sp.textContent = none ? '原価なし' : (it.price ? '値入 ' + Math.round((it.price - it.cost) / it.price * 100) + '%' : '') + (it.costSrc ? (it.price ? '・' : '') + it.costSrc : '');
    sp.classList.toggle('none', none);
  }
  function syncRow(tr, it) {
    var ct = tr.querySelector('td.cat'); if (ct && !ct.contains(document.activeElement)) catCell(ct, it, canWrite(it.dept));
    $$('input[data-f]', tr).forEach(function (inp) { var s = showV(inp.dataset.f, valOf(it, inp.dataset.f)); inp._o = s; if (document.activeElement !== inp) inp.value = s; });
    refreshRow(tr, it);
  }
  var totRaf = 0;
  function updateTotals() {
    if (totRaf) return;
    totRaf = requestAnimationFrame(function () {
      totRaf = 0;
      var t = $('#tPlan'); if (!t) return;
      var ms = []; for (var m = 0; m < P.NM; m++) ms.push(0);
      var qty = 0, jm = 0, sales = 0, gross = 0, n = 0;
      (R.shown || []).forEach(function (it) { if (!R.byId[it.of ? it.of.id : it.id]) return; n++; for (var m2 = 0; m2 < P.NM; m2++) ms[m2] += it.months[m2] || 0; var c = P.calc(it); qty += c.qty; jm += c.jm; sales += c.sales || 0; gross += c.gross || 0; });
      $('#totName').textContent = '計（' + n + ' 品）';
      for (var m3 = 0; m3 < P.NM; m3++) t.querySelector('th[data-t="m' + m3 + '"]').textContent = ms[m3] ? P.fmt(ms[m3]) : '';
      t.querySelector('th[data-t="jm"]').textContent = P.fmt(jm);
      t.querySelector('th[data-t="qty"]').textContent = P.fmt(qty);
      t.querySelector('th[data-t="sales"]').textContent = P.kyen(sales);
      var gt = t.querySelector('th[data-t="gross"]'); gt.textContent = P.kyen(gross); gt.className = 'num' + (gross < 0 ? ' bad' : '');
    });
  }
  function moveDown(inp, dir) {
    var td = inp.closest('td'), tr = td.parentNode, col = Array.prototype.indexOf.call(tr.children, td);
    var t = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling;
    while (t) { var c = t.children[col]; var n = c && c.querySelector('input:not([readonly]):not([disabled]),select:not([disabled])'); if (n) { n.focus(); return; } t = dir > 0 ? t.nextElementSibling : t.previousElementSibling; }
  }
  function bindPlanTable(tb) {
    tb.addEventListener('focusin', function (e) { var t = e.target; if (t.tagName === 'INPUT' && t.classList.contains('n') && !t.readOnly) t.select(); });
    tb.addEventListener('input', function (e) {
      var t = e.target; if (t.readOnly) return;
      if (t.dataset.b) { blankPlanInput(); return; }
      if (t.dataset.f) { t._flush = flushPlan; schedule(t, flushPlan); }
    });
    tb.addEventListener('focusout', function (e) {
      var t = e.target;
      if (t.dataset.b) { var to = e.relatedTarget; if (!(to && to.closest && to.closest('tr.blank'))) setTimeout(function () { tryAddItem(true); }, 0); return; }
      if (t.dataset.f && !t.readOnly) flushPlan(t);
    });
    tb.addEventListener('keydown', function (e) {
      var t = e.target; if (t.tagName !== 'INPUT') return;
      if (e.key === 'Enter') { e.preventDefault(); if (t.dataset.b) { tryAddItem(true); return; } if (!t.readOnly) flushPlan(t); moveDown(t, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape' && t.dataset.f && t._o !== undefined) { clearTimeout(t._t); R.timers.delete(t); t.value = t._o; }
    });
    tb.addEventListener('click', function (e) {
      var b = e.target.closest('button.rm'); if (b) { removeClick(b, 'item'); return; }
      var cb = e.target.closest('button.catb'); if (cb) { openCat(cb); return; }
      var nd = e.target.closest('button.namediff'); if (nd) { toggleNames(nd); return; }
      var ts = e.target.closest('button.tostore'); if (ts) { var ti = R.byId[ts.closest('tr').dataset.id]; if (ti && root.KeikakuAlloc) { root.KeikakuAlloc.go({ id: ti.id, dept: ti.dept }); go('alloc'); } return; }
      var ok = e.target.closest('button.catok'); if (ok) { var tr = ok.closest('tr'), it = R.byId[tr.dataset.id]; if (it && it.catCode) { sendCat(it, tr, it.catCode); var nb = tr.querySelector('button.catb'); if (nb) nb.focus(); } }
    });
  }
  function flushPlan(inp) {
    clearTimeout(inp._t); R.timers.delete(inp);
    if (inp._o === undefined || inp.value === inp._o) return;
    var tr = inp.closest('tr'); var it = tr && R.byId[tr.dataset.id]; if (!it) return;
    var f = inp.dataset.f, v;
    function bad(msg) { pop(inp, msg); inp.value = inp._o; }
    if (TEXTF[f]) {
      v = cleanText(inp.value);
      if (f === 'name' && !v) return bad('品名を空にはできません');
      var max = meta().limits.text[f]; if (v.length > max) return bad(fieldLabel(f) + 'は ' + max + ' 字までです');
    } else {
      var r = P.readNum(inp.value, f === 'loss' ? 'loss' : (f === 'price' || f === 'cost') ? 'yen' : 'qty');
      if (!r.ok) return bad(r.msg);
      v = r.value;
    }
    var shown = showV(f, v);
    if (document.activeElement !== inp) inp.value = shown;
    var before = valOf(it, f);
    if (sameV(before, v)) { inp._o = shown; return; }
    var prev = inp._o; inp._o = shown;
    setValOf(it, f, v); refreshRow(tr, it); updateTotals();
    var opId = newOpId();
    function revert(msg) {
      if (sameV(valOf(it, f), v)) setValOf(it, f, before);
      if (inp._o === shown) { inp._o = prev; if (document.activeElement !== inp) inp.value = prev; }
      refreshRow(tr, it); updateTotals(); pop(inp, msg);
    }
    enqueue(function () { return R.api('saveCell', { id: it.id, field: f, value: v, before: before, opId: opId }); }).then(function (res) {
      if (res && res.ok) {
        if (root.KeikakuAlloc) root.KeikakuAlloc.bump(it.id, it.ver, res.item.ver);
        it.ver = res.item.ver; it.at = res.item.at; if (res.item.by) it.by = res.item.by; if (f === 'cost') { it.costSrc = res.item.costSrc || ''; refreshRow(tr, it); }
        var sv = valOf(res.item, f);
        if (sameV(valOf(it, f), v) && !sameV(sv, v)) { setValOf(it, f, sv); var s2 = showV(f, sv); if (inp._o === shown) { inp._o = s2; if (document.activeElement !== inp) inp.value = s2; } refreshRow(tr, it); updateTotals(); }
      } else if (res && res.conflict) {
        Object.assign(it, res.item); syncRow(tr, it); updateTotals(); pop(inp, res.message || 'ほかの人が先に直していました。いまの値にしました。');
      } else revert((res && res.message) || '保存できませんでした');
    }, function (e) { revert(e.message || '保存できませんでした'); if (e.code === 'GONE') { tr.remove(); delete R.byId[it.id]; } });
  }
  // ---- いちばん下の空いた行（品名と JAN を入れると行になる） ----
  function blankPlanRow(depts) {
    var tr = el('tr', { class: 'blank' });
    var sel = depts.length > 1 ? el('select', { id: 'nbDept', 'data-b': 'dept', 'aria-label': '新しい単品の部門' }, depts.map(function (d) { return el('option', { value: d, text: d }); })) : el('span', { id: 'nbDeptFix', 'data-dept': depts[0], text: depts[0] });
    tr.appendChild(el('td', { class: 'stick nm l' },
      el('input', { class: 't', id: 'nbName', 'data-b': 'name', 'data-help': 'newName', placeholder: '新しい単品の品名', 'aria-label': '新しい単品の品名', autocomplete: 'off' }),
      el('span', { class: 'sub' }, el('input', { class: 't', id: 'nbJan', 'data-b': 'jan', 'data-help': 'jan', placeholder: 'JAN か店の番号（02…）', inputmode: 'numeric', 'aria-label': '新しい単品の JAN か店の番号', autocomplete: 'off', style: { marginTop: '3px', fontWeight: '400' } }), ' ', sel, ' ', areaSel())));
    tr.appendChild(el('td', null, el('input', { class: 'n', id: 'nbPrice', 'data-b': 'price', inputmode: 'numeric', 'aria-label': '新しい単品の平均売価', autocomplete: 'off' })));
    tr.appendChild(el('td', null, el('input', { class: 'n', id: 'nbCost', 'data-b': 'cost', inputmode: 'numeric', 'aria-label': '新しい単品の納価', autocomplete: 'off' })));
    tr.appendChild(el('td', null, el('input', { class: 'n', id: 'nbLoss', 'data-b': 'loss', inputmode: 'decimal', 'aria-label': '新しい単品のロス率', autocomplete: 'off' })));
    tr.appendChild(el('td', { class: 'msg', colspan: String(P.NM + 7 + (me().canWrite ? 1 : 0)), text: '← 品名と JAN を入れると行になります（月の数量はそのあと入れます）。' }));
    return tr;
  }
  var blankT = null;
  /** 新しい単品のエリア（JAN の品は全社・インストアの品はエリアを選ぶ）。エリアは候補を取り込んだときだけ出す */
  function areaSel() {
    var areas = meta().areas || []; if (!areas.length) return null;
    var s = el('select', { id: 'nbArea', 'data-b': 'area', 'data-help': 'newArea', 'aria-label': '新しい単品のエリア' }, el('option', { value: P.AREA_ALL, text: '全社' }), areas.map(function (a) { return el('option', { value: a, text: a }); }));
    if (R.area !== '全部') s.value = R.area;
    return s;
  }
  function blankPlanInput() {
    var j = $('#nbJan'), a = $('#nbArea'); if (j && a) { var jj = P.janOf(j.value); if (jj && !P.isInstore(jj)) a.value = P.AREA_ALL; }
    clearTimeout(blankT); blankT = setTimeout(function () { tryAddItem(false); }, 700);
  }
  function tryAddItem(fromBlur) {
    clearTimeout(blankT);
    var nmI = $('#nbName'), janI = $('#nbJan'); if (!nmI || R.adding) return;
    var name = cleanText(nmI.value), jan = P.janOf(janI.value);
    if (!name || !jan) { if (fromBlur && (name || jan)) pop(name ? janI : nmI, name ? 'JAN を入れると行になります' : '品名を入れると行になります', true); return; }
    if (!P.janOk(jan)) { if (fromBlur) pop(janI, 'JAN の桁か確かめの数字が合いません（8けたか13けた）'); return; }
    if (name.length > meta().limits.text.name) { pop(nmI, '品名は ' + meta().limits.text.name + ' 字までです'); return; }
    var pr = P.readNum($('#nbPrice').value, 'yen'), co = P.readNum($('#nbCost').value, 'yen'), lo = P.readNum($('#nbLoss').value, 'loss');
    if (!pr.ok || !co.ok || !lo.ok) { pop(!pr.ok ? $('#nbPrice') : !co.ok ? $('#nbCost') : $('#nbLoss'), (!pr.ok ? pr : !co.ok ? co : lo).msg); return; }
    var asel = $('#nbArea'), inst = P.isInstore(jan);
    var area = inst ? (asel && asel.value !== P.AREA_ALL ? asel.value : '') : P.AREA_ALL;
    if (inst && !area) { if (fromBlur || !asel) pop(asel || janI, asel ? 'インストアの品（02 で始まる番号）は、エリアを選びます（エリアの中で1つの品）' : 'インストアの品は、管理者が候補を取り込んだ後に足せます（エリアの一覧が要ります）'); return; }
    var dupe = R.D.items.filter(function (x) { return x.jan === jan && areaOf(x) === area; })[0];
    if (dupe) { pop(janI, area === P.AREA_ALL ? '同じ JAN の行がもうあります（' + jan + '）' : '同じエリア（' + area + '）に同じ番号の行がもうあります（' + dupe.name + '）'); return; }
    var dsel = $('#nbDept'), dfix = $('#nbDeptFix'); var dept = dsel ? dsel.value : dfix ? dfix.getAttribute('data-dept') : '';
    var body = { opId: R.blankOp || (R.blankOp = newOpId()), dept: dept, area: area, name: name, jan: jan, price: pr.value, cost: co.value };
    if (lo.value !== null) body.loss = lo.value;
    R.adding = true;
    enqueue(function () { return R.api('addItem', body); }).then(function (r) {
      R.adding = false;
      if (!r.ok) { pop(janI, r.message || '足せませんでした'); return; }
      R.blankOp = null;
      var it = r.item; if (!R.byId[it.id]) { R.D.items.push(it); R.byId[it.id] = it; if (R.shown) R.shown.push(it); }
      var blank = $('#tPlan tr.blank'); var row = planRow(it);
      if (blank) blank.parentNode.insertBefore(row, blank); else $('#tPlan tbody').appendChild(row);
      ['#nbName', '#nbJan', '#nbPrice', '#nbCost', '#nbLoss'].forEach(function (s) { var x = $(s); if (x) x.value = ''; });
      updateTotals(); renderSide(); $('#planHint').textContent = hintText(R.shown.length, '品');
      var first = row.querySelector('input[data-f="m3"]'); if (first) first.focus();
      pop(row.firstChild, '足しました。月の数量を入れます（4月から）。', true);
    }, function (e) { R.adding = false; pop(nmI, e.message || '足せませんでした'); });
  }
  // ---- 消す（2回押す） ----
  function removeClick(b, kind) {
    if (!b.classList.contains('armed')) {
      b.classList.add('armed'); b.textContent = 'もう一度押すと消す';
      b._t = setTimeout(function () { b.classList.remove('armed'); b.textContent = '消す'; }, 4000);
      return;
    }
    clearTimeout(b._t); b.disabled = true;
    var tr = b.closest('tr'), op = b._op || (b._op = newOpId());   // 同じ釦のやり直し（鍵で断られた）は同じ送りの札
    var undo = function () { b.disabled = false; b.classList.remove('armed'); b.textContent = '消す'; b._op = null; };
    var fail = function (e) { if (!writeErr(e, '消せませんでした', function () { b.classList.add('armed'); removeClick(b, kind); })) { undo(); pop(b, e.message); } else { b.disabled = false; b.classList.remove('armed'); b.textContent = '消す'; } };
    if (kind === 'item') {
      var it = R.byId[tr.dataset.id]; if (!it) return;
      enqueue(function () { return R.api('removeItem', { id: it.id, ver: it.ver, opId: op }); }, { wait: '「' + it.name + '」を計画から消しています…' }).then(function (r) {
        if (r.ok) {
          tr.remove(); delete R.byId[it.id];
          R.D.items = R.D.items.filter(function (x) { return x.id !== it.id; }); R.shown = (R.shown || []).filter(function (x) { return x.id !== it.id; });
          updateTotals(); renderSide(); $('#planHint').textContent = hintText(R.shown.length, '品');
          pop($('#planWrap'), '「' + it.name + '」を消しました（記録に残ります）。', true);
        } else { undo(); if (r.item) { Object.assign(it, r.item); syncRow(tr, it); } pop(b, r.message || '消せませんでした'); }
      }, fail);
    } else {
      var s = R.stepById[tr.dataset.sid]; if (!s) return;
      enqueue(function () { return R.api('removeStep', { id: s.id, ver: s.ver, opId: op }); }, { wait: '「' + s.name + '」を段取り表から消しています…' }).then(function (r) {
        if (r.ok) {
          tr.remove(); delete R.stepById[s.id]; R.D.steps = R.D.steps.filter(function (x) { return x.id !== s.id; });
          renderSide(); renderNow(); pop($('#stepWrap'), '「' + s.name + '」を消しました（記録に残ります）。', true);
        } else { undo(); if (r.item) { Object.assign(s, r.item); syncStepRow(tr, s); } pop(b, r.message || '消せませんでした'); }
      }, fail);
    }
  }

  // =================================================================== 2. 段取り表
  var PAIR = { pf: 'pt', pt: 'pf', ef: 'et', et: 'ef' };
  function curIdx() { var ph = P.phaseOf(year(), R.now); return ph.kind === 'before' ? 0 : ph.idx; }
  function renderSteps() {
    var list = filteredSteps(); var w = me().canWrite; var y = year();
    R.el.appendChild(el('div', { class: 'tools' }, el('h2', { text: '2. 段取り表' }), el('span', { class: 'hint', id: 'stepHint', text: hintText(list.length, '項目') }),
      el('span', { class: 'chips', role: 'group', 'aria-label': '出す行' },
        el('button', { type: 'button', class: 'chip' + (R.stepFilter !== 'month' ? ' on' : ''), 'data-sf-filter': 'all', 'aria-pressed': String(R.stepFilter !== 'month'), text: '全部' }),
        el('button', { type: 'button', class: 'chip' + (R.stepFilter === 'month' ? ' on' : ''), 'data-sf-filter': 'month', 'aria-pressed': String(R.stepFilter === 'month'), text: '今月にかかる行' })),
      w ? el('span', { class: 'udg', role: 'group', 'aria-label': '元に戻す・やり直す' },
        el('button', { type: 'button', class: 'btn', id: 'udUndo', 'aria-keyshortcuts': 'Control+Z', text: '↶ 元に戻す' }),
        el('button', { type: 'button', class: 'btn', id: 'udRedo', 'aria-keyshortcuts': 'Control+Y', text: '↷ やり直す' })) : null,
      el('span', { class: 'sp' }), fileButtons()));
    R.el.appendChild(el('div', { class: 'legend' },
      el('span', null, el('span', { class: 'sw prep' }), '準備の期間'), el('span', null, el('span', { class: 'sw exec' }), '実行の期間'),
      el('span', null, el('span', { class: 'sw std' }), '目安（日付を入れる前・本部の標準の月）'), el('span', { text: '太い枠＝今月' }),
      w ? el('span', { text: '帯はつかんで動かす（端＝伸び縮み・準備と実行の境＝境だけ・1日ずつ）・日付と進み具合は選んだらすぐ保存・Ctrl+Z で1手戻る' }) : null));
    R.stageEl = el('div', { id: 'stage' }); R.el.appendChild(R.stageEl);
    var cur = curIdx();
    var thead = el('thead'), hr = el('tr', { class: 'hd' });
    hr.appendChild(el('th', { class: 'stick l' }, '実施項目', el('span', { class: 'unit', text: '部門・標準の段' })));
    hr.appendChild(el('th', { text: '進み具合' }));
    P.PERIOD.forEach(function (p, i) { hr.appendChild(el('th', { class: 'bd' + (i === P.OPS_FROM ? ' fy' : '') + (i === cur ? ' cur' : ''), title: (y + p.yOff) + '年' + p.m + '月' }, el('span', { class: 'sm', text: monthTop(i) }), p.m + '月')); });
    ['pf', 'pt', 'ef', 'et'].forEach(function (k) { hr.appendChild(th2(k[0] === 'p' ? '準備' : '実行', k[1] === 'f' ? '開始' : '終了')); });
    hr.appendChild(el('th', { text: '担当' })); hr.appendChild(el('th', { text: 'メモ' }));
    if (w) hr.appendChild(el('th', { text: '戻す・消す', title: '標準の行は「目安に戻す」（日付を消して点線の目安へ）・足した行は「消す」' }));
    thead.appendChild(hr);
    var table = el('table', { class: 'g', id: 'tStep' }, thead); var tb = el('tbody'); table.appendChild(tb);
    R.el.appendChild(el('div', { class: 'tbl-wrap', id: 'stepWrap' }, table));
    var hs = thead.querySelectorAll('th.bd');                            // 帯の幅＝月の列 15 本の幅（測るのは見出しだけ・1回）
    var lw = hs.length === P.NM ? +(hs[P.NM - 1].getBoundingClientRect().right - hs[0].getBoundingClientRect().left).toFixed(2) : 0;
    if (lw > 0) table.style.setProperty('--lanew', lw + 'px');
    var blankDepts = writableInView();
    if (!list.length) R.el.appendChild(el('p', { class: 'empty', text: R.stepFilter === 'month' ? '今月にかかる段取りはありません。「全部」で全部の行を出します。' : '当てはまる段取りがありません。' }));
    bindFileButtons();
    $$('button[data-sf-filter]', R.el).forEach(function (b) { b.addEventListener('click', function () { R.stepFilter = b.getAttribute('data-sf-filter'); render(); }); });
    if (w) { $('#udUndo').addEventListener('click', function () { udRun('undo'); }); $('#udRedo').addEventListener('click', function () { udRun('redo'); }); udPaint(); }
    bindStepTable(tb);
    renderRows(tb, list, stepRow, function () { if (blankDepts.length && R.stepFilter !== 'month') tb.appendChild(blankStepRow(blankDepts)); });
    if (R.stage) showStage();
  }
  /** 帯（15か月）: 今月の枠と、準備・実行の帯（1日の目・升は行の形に最初からある） */
  function bandCells(tr, s, cur) {
    var cells = tr.querySelectorAll('td.bd');
    for (var i = 0; i < cells.length; i++) { var c = 'bd' + (i === cur ? ' cur' : ''); if (cells[i].className !== c) cells[i].className = c; }
    drawBars(tr, P.stepBars(s, year()));
    rsCell(tr, s);
  }
  /** 標準の行の「目安に戻す」（日付が1つでも入っていれば出す・書ける人だけ） */
  function rsCell(tr, s) {
    if (!s.std || !canWrite(s.dept)) return;
    var td = tr.lastChild; if (!td || !td.classList.contains('op')) return;
    var has = !!(s.pf || s.pt || s.ef || s.et), b = td.firstChild;
    if (has && !b) td.appendChild(el('button', { type: 'button', class: 'rs', text: '目安に戻す', 'aria-label': s.name + ' 目安に戻す', title: '日付を消して、本部の標準の月（点線の目安）に戻します。↶ 元に戻すで日付に戻せます' }));
    else if (!has && b) td.removeChild(b);
  }
  /** 帯の位置と幅（月の列にそろえた %・期間の外の帯は出さない） */
  function drawBars(tr, bars) {
    var lane = tr.querySelector('.lane'); if (!lane) return;
    var y = year(), w = 100 / P.NM, rg = P.bandRange(y);
    ['prep', 'exec'].forEach(function (k, j) {
      var e = lane.children[j], b = bars[k];
      if (!b || b.to < rg.from || b.from > rg.to) { e.hidden = true; return; }
      var l = P.xOfDate(b.from, y, w), r = P.xOfDate(b.to, y, w, true);
      e.hidden = false; e.style.left = l + '%'; e.style.width = (r - l) + '%';
      var c = 'bar ' + (k === 'prep' ? 'pr' : 'ex') + (bars.std ? ' sd' : '') + (e.classList.contains('grab') ? ' grab' : '');
      if (e.className !== c) e.className = c;
    });
  }

  // ---- 帯をつかんで動かす（0.2.4・本物のマウス・ペン。指は日付の欄で）: 真ん中＝動かす・端＝伸び縮み・準備と実行の境＝境だけ・目は 1 日 ----
  //   動かしている間は窓口に行かない（離してから1回だけ送る）。描き直すのはその行の帯2本だけ。Esc・つかみが切れた＝元に戻す。
  var BD = null, bdRaf = 0, bdX = 0, bdY = 0, BAND_EDGE = 6;
  function bandMode(x, bar) {
    var tr = bar.closest('tr[data-sid]'), s = tr && R.stepById[tr.dataset.sid]; if (!s) return null;
    var bars = P.stepBars(s, year()), part = bar.getAttribute('data-part'), r = bar.getBoundingClientRect();
    if (P.bandGap(bars) >= 0) {
      var lane = bar.parentNode, pe = lane.children[0], ee = lane.children[1];
      if (!pe.hidden && !ee.hidden && Math.abs(x - (pe.getBoundingClientRect().right + ee.getBoundingClientRect().left) / 2) <= BAND_EDGE) return { s: s, tr: tr, bars: bars, part: part, how: 'edge' };
    }
    var how = r.width >= 3 * BAND_EDGE ? (x - r.left <= BAND_EDGE ? 'l' : r.right - x <= BAND_EDGE ? 'r' : 'move') : (x < r.left ? 'l' : x > r.right ? 'r' : 'move');
    var b = bars[part], rg = P.bandRange(year());                        // 期間の外で切れて見える端は、つかんでも伸び縮みにしない（帯ごと動かす）
    if (b && ((how === 'l' && b.from < rg.from) || (how === 'r' && b.to > rg.to))) how = 'move';
    return { s: s, tr: tr, bars: bars, part: part, how: how };
  }
  function bandHover(e) {
    var bar = e.target.closest && e.target.closest('.bar'); if (!bar || !bar.closest('tr.cw')) return;
    var m = bandMode(e.clientX, bar), c = !m ? '' : m.how === 'move' ? 'grab' : 'ew-resize';
    if (bar.style.cursor !== c) bar.style.cursor = c;
  }
  function bandDown(e) {
    if (e.button !== 0 || e.pointerType === 'touch' || BD) return;
    var bar = e.target.closest && e.target.closest('.bar'); if (!bar) return;
    var tr = bar.closest('tr.cw'); if (!tr) return;
    var m = bandMode(e.clientX, bar); if (!m || !canWrite(m.s.dept)) return;
    e.preventDefault();
    var lr = bar.parentNode.getBoundingClientRect(), w = lr.width / P.NM, b = m.bars[m.part];
    BD = { m: m, el: bar, id: e.pointerId, x0: e.clientX, left: lr.left, w: w, grab: b ? e.clientX - lr.left - P.xOfDate(b.from, year(), w) : 0, on: false, key: '' };
    try { bar.setPointerCapture(e.pointerId); } catch (_) { /* 取れなくても、離した所で終わる */ }
  }
  function bandMove(e) {
    if (!BD) { bandHover(e); return; }
    if (e.pointerId !== BD.id) return;
    if (!BD.on) { if (Math.abs(e.clientX - BD.x0) < 3) return; BD.on = true; bandStart(); }
    bdX = e.clientX; bdY = e.clientY;
    if (!bdRaf) bdRaf = requestAnimationFrame(bandFrame);
  }
  function bandStart() {
    if (root.KeikakuHelp) root.KeikakuHelp.hide();
    BD.m.tr.classList.add('drag'); (BD.m.how === 'edge' ? Array.prototype.slice.call(BD.el.parentNode.children) : [BD.el]).forEach(function (b) { b.classList.add('grab'); });
    document.body.classList.add(BD.m.how === 'move' ? 'bdrag-move' : 'bdrag-size');
    BD.tip = el('div', { class: 'btip', role: 'status' }); document.body.appendChild(BD.tip);
  }
  function bandAt(d, x) { return P.dragBars(d.m.bars, d.m.part, d.m.how, x - d.left, d.grab, year(), d.w); }
  function bandFrame() {
    bdRaf = 0; if (!BD || !BD.on) return;
    var t0 = performance.now(), nb = bandAt(BD, bdX), key = JSON.stringify([nb.prep, nb.exec]);
    if (key !== BD.key) {
      BD.key = key; drawBars(BD.m.tr, nb);
      var m = BD.m, t = m.how === 'edge' ? '準備 ' + P.barText(nb.prep) + '／実行 ' + P.barText(nb.exec) : (m.part === 'prep' ? '準備 ' : '実行 ') + P.barText(nb[m.part]);
      BD.tip.textContent = t + (m.bars.std ? '（目安を日付にする）' : '');
    }
    var tf = bdX > window.innerWidth / 2 ? 'translate(' + Math.round(bdX - 14) + 'px,' + Math.round(Math.max(4, bdY - 40)) + 'px) translateX(-100%)' : 'translate(' + Math.round(bdX + 14) + 'px,' + Math.round(Math.max(4, bdY - 40)) + 'px)';   // 札の大きさを測らない（1コマを軽く）
    if (BD.tf !== tf) { BD.tip.style.transform = tf; BD.tf = tf; }
    R.perf.bandFrame = Math.max(R.perf.bandFrame || 0, performance.now() - t0);
  }
  function bandClear(d) {
    d.m.tr.classList.remove('drag'); document.body.classList.remove('bdrag-move', 'bdrag-size');
    Array.prototype.slice.call(d.el.parentNode.children).forEach(function (b) { b.classList.remove('grab'); });
    if (d.tip && d.tip.parentNode) d.tip.parentNode.removeChild(d.tip);
    try { d.el.releasePointerCapture(d.id); } catch (_) { /* もう外れている */ }
  }
  function bandCancel() {
    var d = BD; BD = null; if (bdRaf) { cancelAnimationFrame(bdRaf); bdRaf = 0; }
    if (!d) return;
    if (d.on) { bandClear(d); bandCells(d.m.tr, d.m.s, curIdx()); }
  }
  function bandUp(e) {
    if (!BD || e.pointerId !== BD.id) return;
    var d = BD; BD = null; if (bdRaf) { cancelAnimationFrame(bdRaf); bdRaf = 0; }
    if (!d.on) return;                                                  // 押しただけ（動かしていない）
    var t0 = performance.now(), s = d.m.s;
    var nb = bandAt(d, e.clientX);
    bandClear(d);
    var body = P.barDates(s, nb);
    if (!body) { bandCells(d.m.tr, s, curIdx()); return; }
    commitBand(d.m.tr, s, body, t0, d.m.how === 'edge' || d.m.bars.std ? '帯' : d.m.part === 'prep' ? '準備の帯' : '実行の帯');
  }
  /** 離した帯（と「目安に戻す」）を、すぐ画面に入れてから送る（日付の欄も同じ値に・送りは1回・食い違いはいまの日付に戻す・元に戻すに1手積む） */
  function commitBand(tr, s, body, t0, what) {
    var prev = {}, keys = Object.keys(body.dates);
    keys.forEach(function (k) { prev[k] = s[k] || ''; s[k] = body.dates[k]; });
    syncStepRow(tr, s); renderNow();
    R.perf.bandDrop = performance.now() - t0;
    var anchor = tr.querySelector('.lane'), opId = newOpId();
    var ue = udPush(s, what, body.before, body.dates, true);
    function revert(msg) {
      udDrop(ue);
      keys.forEach(function (k) { if (s[k] === body.dates[k]) s[k] = prev[k]; });
      syncStepRow(tr, s); renderNow(); pop(anchor, msg || '保存できませんでした');
    }
    enqueue(function () { return R.api('saveStepDates', { id: s.id, dates: body.dates, before: body.before, opId: opId }); }).then(function (res) {
      if (res && res.ok) {
        s.ver = res.item.ver; s.at = res.item.at; if (res.item.by) s.by = res.item.by;
        keys.forEach(function (k) { if (res.item[k] !== body.dates[k]) { ue.to[k] = res.item[k]; if (s[k] === body.dates[k]) s[k] = res.item[k]; } });
        syncStepRow(tr, s); R.perf.bandSave = performance.now() - t0;
      } else if (res && res.conflict) { udDrop(ue); Object.assign(s, res.item); syncStepRow(tr, s); renderNow(); pop(anchor, res.message || 'ほかの人が先に日付を直していました。いまの日付にしました。'); }
      else revert(res && res.message);
    }, function (e) { revert(e.message); });
  }
  /** 標準の行を、日付を入れる前（点線の目安）へ戻す（日付を 4 つとも空に・1回で・元に戻すで日付へ戻せる） */
  function resetStd(b) {
    var tr = b.closest('tr[data-sid]'), s = tr && R.stepById[tr.dataset.sid]; if (!s || !s.std || !canWrite(s.dept)) return;
    var body = { dates: {}, before: {} };
    ['pf', 'pt', 'ef', 'et'].forEach(function (k) { if (s[k]) { body.dates[k] = ''; body.before[k] = s[k]; } });
    if (!Object.keys(body.dates).length) return;
    commitBand(tr, s, body, performance.now(), '目安に戻す');
  }

  // ---- 元に戻す・やり直す（0.2.7・段取り表）: 1手＝1つの行の欄（帯は日付 1〜4 つを1手・ほかは1欄）。開いている間だけ覚える（100手まで）。----
  //   戻すのも「いまの値（戻す前）」を添えて送る＝ほかの人が後から直した所は、戻さずにいまの値を見せる。送りは保存の列に並ぶ（押した順に1つずつ）。
  var UNDO_MAX = 100;
  function udPush(s, what, from, to, dates) {
    var x = { sid: s.id, name: s.name, what: what, from: Object.assign({}, from), to: Object.assign({}, to), dates: !!dates };
    UD.undo.push(x); if (UD.undo.length > UNDO_MAX) UD.undo.shift();
    UD.redo.length = 0; udPaint();
    return x;
  }
  function udDrop(x) {
    [UD.undo, UD.redo].forEach(function (st) { var i = st.indexOf(x); if (i >= 0) st.splice(i, 1); });
    udPaint();
  }
  function udClear() { UD.undo.length = 0; UD.redo.length = 0; udPaint(); }
  function udText(x) { return x.name + '「' + x.what + '」'; }
  function udPaint() {
    var u = document.getElementById('udUndo'), r = document.getElementById('udRedo'); if (!u || !r) return;
    var a = UD.undo[UD.undo.length - 1], b = UD.redo[UD.redo.length - 1];
    u.disabled = !a; r.disabled = !b;
    u.title = a ? '元に戻す: ' + udText(a) + '（Ctrl+Z）' : '元に戻す（Ctrl+Z）: まだ戻す所はありません';
    r.title = b ? 'やり直す: ' + udText(b) + '（Ctrl+Y）' : 'やり直す（Ctrl+Y）: 元に戻した後に使えます';
  }
  function stepVal(s, k) { return s[k] || (k === 'status' ? '未着手' : ''); }
  /** 戻した欄を、行の帯と欄に出す（手を置いている欄も・押したのは今なので）・行が隠れていれば見える所へ送って光らせる */
  function udShow(s, keys) {
    var tr = R.el.querySelector('#tStep tr[data-sid="' + s.id + '"]'); if (!tr) return null;
    syncStepRow(tr, s);
    keys.forEach(function (k) { var i = tr.querySelector('[data-sf="' + k + '"]'); if (i) i.value = stepVal(s, k); });
    if (!keys.length) return tr;
    var w = tr.closest('.tbl-wrap'), r = tr.getBoundingClientRect(), wr = w && w.getBoundingClientRect();
    if (wr && (r.top < wr.top + 40 || r.bottom > wr.bottom)) w.scrollTop += r.top - wr.top - wr.height / 3;
    tr.classList.remove('udf'); void tr.offsetWidth; tr.classList.add('udf');
    return tr;
  }
  function udRun(dir) {
    if (BD) return;
    flushAll();
    var st = dir === 'undo' ? UD.undo : UD.redo, other = dir === 'undo' ? UD.redo : UD.undo, x = st.pop();
    var btn = document.getElementById(dir === 'undo' ? 'udUndo' : 'udRedo');
    if (!x) { udPaint(); return; }
    var set = dir === 'undo' ? x.from : x.to, exp = dir === 'undo' ? x.to : x.from, keys = Object.keys(set);
    var s = R.stepById[x.sid];
    if (!s) { udPaint(); pop(btn, udText(x) + 'の行が見つからないので、戻せません（消されたか、年度が替わりました）。'); return; }
    if (keys.some(function (k) { return stepVal(s, k) !== (exp[k] || (k === 'status' ? '未着手' : '')); })) { udPaint(); pop(btn, udText(x) + 'は、その後に直されているので戻せません。'); return; }
    var t0 = performance.now();
    keys.forEach(function (k) { s[k] = set[k]; });
    other.push(x); udPaint();
    udShow(s, keys); renderNow();
    pop(btn, (dir === 'undo' ? '↶ 元に戻しました: ' : '↷ やり直しました: ') + udText(x), true);
    R.perf.undoShow = performance.now() - t0;
    function back(msg) {                                                 // 送れなかった: 画面を戻す前の値へ・手は元の山へ
      keys.forEach(function (k) { if (s[k] === set[k]) s[k] = exp[k]; });
      var i = other.indexOf(x); if (i >= 0) { other.splice(i, 1); st.push(x); }
      udPaint(); udShow(s, keys); renderNow(); pop(btn, msg || '保存できませんでした');
    }
    var opId = newOpId(), call = x.dates
      ? function () { return R.api('saveStepDates', { id: s.id, dates: set, before: exp, opId: opId }); }
      : function () { return R.api('saveStep', { id: s.id, field: keys[0], value: set[keys[0]], before: exp[keys[0]], opId: opId }); };
    enqueue(call).then(function (res) {
      if (res && res.ok) {
        s.ver = res.item.ver; s.at = res.item.at; if (res.item.by) s.by = res.item.by;
        keys.forEach(function (k) { if (s[k] === set[k] && res.item[k] !== set[k]) s[k] = res.item[k]; });
        udShow(s, []); R.perf.undoSave = performance.now() - t0;
      } else if (res && res.conflict) {
        udDrop(x); Object.assign(s, res.item); udShow(s, keys); renderNow();
        pop(btn, 'ほかの人が後から直していたので、' + udText(x) + 'は戻しませんでした。いまの値にしました。');
      } else back(res && res.message);
    }, function (e) {
      if (e && e.code === 'GONE') { udDrop(x); keys.forEach(function (k) { if (s[k] === set[k]) s[k] = exp[k]; }); udShow(s, keys); renderNow(); pop(btn, e.message); return; }
      back(e && e.message);
    });
  }
  /** Ctrl+Z（Mac は ⌘Z）＝元に戻す・Ctrl+Y／Ctrl+Shift+Z＝やり直す。字を打っている途中の欄では、その欄の字の取り消し（ふつうの動き）のまま */
  document.addEventListener('keydown', function (e) {
    if (!R || !R.D || R.view !== 'steps' || !me().canWrite || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    var k = String(e.key || '').toLowerCase(), z = k === 'z' || e.code === 'KeyZ', yk = k === 'y' || e.code === 'KeyY';
    if (!z && !yk) return;
    var g = document.getElementById('guideBox'); if (g && !g.hidden) return;
    var a = document.activeElement;
    if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'date' && a.type !== 'checkbox' && a.type !== 'file' && (!a.dataset.sf || a.value !== a._o)))) return;
    e.preventDefault();
    udRun(z && !e.shiftKey ? 'undo' : 'redo');
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && BD && BD.on) { e.preventDefault(); bandCancel(); } });
  window.addEventListener('blur', function () { if (BD) bandCancel(); });
  /** 段取りの行の形を1回だけ作る（行ごとに写して値を入れる・描く速さ） */
  function stepRowTpl() {
    var y = year();
    var tr = el('tr');
    tr.appendChild(el('td', { class: 'stick nm l' }));
    tr.appendChild(el('td', null, el('select', { 'data-sf': 'status' }, P.STEP_STATUS.map(function (o) { return el('option', { value: o, text: o }); }))));
    for (var i = 0; i < P.NM; i++) tr.appendChild(el('td', { class: 'bd' }, i ? null : el('div', { class: 'lane' },
      el('i', { class: 'bar pr', 'data-part': 'prep', 'data-help': 'band', hidden: true }), el('i', { class: 'bar ex', 'data-part': 'exec', 'data-help': 'band', hidden: true }))));
    ['pf', 'pt', 'ef', 'et'].forEach(function (k) { tr.appendChild(el('td', null, el('input', { type: 'date', class: 'd', 'data-sf': k, min: (y - 1) + '-07-01', max: (y + 1) + '-06-30' }))); });
    tr.appendChild(el('td', { class: 'own l' }, el('input', { class: 't', 'data-sf': 'owner', autocomplete: 'off', maxlength: String(P.STEP_TEXT_MAX.owner) })));
    tr.appendChild(el('td', { class: 'memo l' }, el('input', { class: 't', 'data-sf': 'memo', autocomplete: 'off', maxlength: String(P.STEP_TEXT_MAX.memo) })));
    if (me().canWrite) tr.appendChild(el('td', { class: 'op l' }));
    return tr;
  }
  function stepRow(s) {
    var w = canWrite(s.dept), cur = curIdx();
    if (!R.stepTpl || R.stepTplYear !== year()) { R.stepTpl = stepRowTpl(); R.stepTplYear = year(); }
    var tr = R.stepTpl.cloneNode(true);
    tr.setAttribute('data-sid', s.id); if (w) tr.className = 'cw';
    var nm = tr.firstChild; nm.style.borderLeft = '5px solid ' + deptColor(s.dept).accent;
    if (!s.std && w) { var ni = el('input', { class: 't', 'data-sf': 'name', autocomplete: 'off', 'aria-label': '実施項目', value: s.name, maxlength: String(P.STEP_TEXT_MAX.name) }); ni._o = s.name; nm.appendChild(ni); }
    else nm.appendChild(el('b', { text: s.name }));
    if (s.std) nm.appendChild(el('span', { class: 'tag std', text: '標準' }));
    nm.appendChild(el('span', { class: 'sub', text: s.dept + (s.guide ? '・' + s.guide : '') }));
    var sel = tr.querySelector('select');
    sel.value = s.status || '未着手'; sel._o = sel.value; sel.className = 'st' + Math.max(0, P.STEP_STATUS.indexOf(sel.value));
    sel.setAttribute('aria-label', s.name + ' 進み具合'); if (!w) sel.disabled = true;
    var ins = tr.getElementsByTagName('input');
    for (var i = 0; i < ins.length; i++) {
      var inp = ins[i], f = inp.getAttribute('data-sf'); if (f === 'name') continue;
      var v = s[f] || ''; inp.value = v; inp._o = v;
      inp.setAttribute('aria-label', s.name + ' ' + P.STEP_FIELDS[f]);
      if (!w) inp.readOnly = true;
    }
    if (me().canWrite && !s.std && w) tr.lastChild.appendChild(el('button', { type: 'button', class: 'rm', text: '消す' }));
    bandCells(tr, s, cur);
    return tr;
  }
  function syncStepRow(tr, s) {
    $$('[data-sf]', tr).forEach(function (inp) { var v = s[inp.dataset.sf] || (inp.dataset.sf === 'status' ? '未着手' : ''); inp._o = v; if (document.activeElement !== inp) inp.value = v; if (inp.tagName === 'SELECT') inp.className = 'st' + Math.max(0, P.STEP_STATUS.indexOf(v)); });
    bandCells(tr, s, curIdx());
  }
  function bindStepTable(tb) {
    tb.addEventListener('input', function (e) {
      var t = e.target; if (t.readOnly || t.disabled) return;
      if (t.dataset.b) { blankStepInput(); return; }
      if (t.dataset.sf && t.type !== 'date' && t.tagName !== 'SELECT') { t._flush = flushStep; schedule(t, flushStep); }
    });
    tb.addEventListener('change', function (e) { var t = e.target; if (t.dataset.sf && (t.type === 'date' || t.tagName === 'SELECT') && !t.readOnly && !t.disabled) flushStep(t); });
    tb.addEventListener('focusout', function (e) {
      var t = e.target;
      if (t.dataset.b) { var to = e.relatedTarget; if (!(to && to.closest && to.closest('tr.blank'))) setTimeout(function () { tryAddStep(true); }, 0); return; }
      if (t.dataset.sf && !t.readOnly && !t.disabled && t.tagName !== 'SELECT') flushStep(t);
    });
    tb.addEventListener('keydown', function (e) {
      var t = e.target; if (t.tagName !== 'INPUT') return;
      if (e.key === 'Enter') { e.preventDefault(); if (t.dataset.b) { tryAddStep(true); return; } if (!t.readOnly) flushStep(t); moveDown(t, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape' && t.dataset.sf && t._o !== undefined) { clearTimeout(t._t); R.timers.delete(t); t.value = t._o; }
    });
    tb.addEventListener('click', function (e) { var b = e.target.closest('button.rm'); if (b) { removeClick(b, 'step'); return; } var r = e.target.closest('button.rs'); if (r) resetStd(r); });
    tb.addEventListener('pointerdown', bandDown);
    tb.addEventListener('pointermove', bandMove);
    tb.addEventListener('pointerup', bandUp);
    tb.addEventListener('pointercancel', bandCancel);
    tb.addEventListener('lostpointercapture', function (e) { if (BD && e.pointerId === BD.id) bandCancel(); });
  }
  function flushStep(inp) {
    clearTimeout(inp._t); R.timers.delete(inp);
    var f = inp.dataset.sf; var tr = inp.closest('tr'); var s = tr && R.stepById[tr.dataset.sid]; if (!s) return;
    var v = inp.tagName === 'SELECT' || inp.type === 'date' ? (inp.value || '') : cleanText(inp.value);
    if (v === inp._o) return;
    function bad(msg) { pop(inp, msg); inp.value = inp._o; }
    if (f === 'name' && !v) return bad('実施項目を空にはできません');
    if (P.STEP_TEXT_MAX[f] && v.length > P.STEP_TEXT_MAX[f]) return bad(P.STEP_FIELDS[f] + 'は ' + P.STEP_TEXT_MAX[f] + ' 字までです');
    if (PAIR[f] && v) {
      var d = P.readDate(v, year()); if (!d.ok) return bad(d.msg);
      var o = s[PAIR[f]]; var from = f === 'pf' || f === 'ef' ? v : o, to = f === 'pf' || f === 'ef' ? o : v;
      if (from && to && from > to) return bad((f[0] === 'p' ? '準備' : '実行') + 'の終了は、開始と同じ日か後にします');
    }
    var before = s[f] || (f === 'status' ? '未着手' : '');
    if (before === v) { inp._o = v; return; }
    var prev = inp._o; inp._o = v; s[f] = v;
    if (document.activeElement !== inp && inp.tagName !== 'SELECT') inp.value = v;
    if (f === 'status') { inp.className = 'st' + Math.max(0, P.STEP_STATUS.indexOf(v)); renderNow(); }
    if (PAIR[f]) bandCells(tr, s, curIdx());
    var opId = newOpId(), kv = function (x) { var o = {}; o[f] = x; return o; };
    var ue = udPush(s, P.STEP_FIELDS[f], kv(before), kv(v), !!PAIR[f]);
    function revert(msg) {
      udDrop(ue);
      if (s[f] === v) s[f] = before;
      if (inp._o === v) { inp._o = prev; if (document.activeElement !== inp || inp.tagName === 'SELECT') inp.value = prev; }
      if (f === 'status') { inp.className = 'st' + Math.max(0, P.STEP_STATUS.indexOf(inp.value)); renderNow(); }
      if (PAIR[f]) bandCells(tr, s, curIdx());
      pop(inp, msg);
    }
    enqueue(function () { return R.api('saveStep', { id: s.id, field: f, value: v, before: before, opId: opId }); }).then(function (res) {
      if (res && res.ok) {
        s.ver = res.item.ver; s.at = res.item.at; if (res.item.by) s.by = res.item.by;
        if (res.item[f] !== v) ue.to[f] = res.item[f];
        if (s[f] === v && res.item[f] !== v) { s[f] = res.item[f]; if (inp._o === v) { inp._o = res.item[f]; if (document.activeElement !== inp) inp.value = res.item[f]; } }
      } else if (res && res.conflict) { udDrop(ue); Object.assign(s, res.item); syncStepRow(tr, s); renderNow(); pop(inp, res.message || 'ほかの人が先に直していました。いまの値にしました。'); }
      else revert((res && res.message) || '保存できませんでした');
    }, function (e) { revert(e.message || '保存できませんでした'); });
  }
  function blankStepRow(depts) {
    var tr = el('tr', { class: 'blank' });
    var sel = depts.length > 1 ? el('select', { id: 'nsDept', 'data-b': 'dept', 'aria-label': '足す段取りの部門' }, depts.map(function (d) { return el('option', { value: d, text: d }); })) : el('span', { id: 'nsDeptFix', 'data-dept': depts[0], text: depts[0] });
    tr.appendChild(el('td', { class: 'stick nm l' }, el('input', { class: 't', id: 'nsName', 'data-b': 'name', placeholder: '足す実施項目', 'aria-label': '足す実施項目', autocomplete: 'off', maxlength: String(P.STEP_TEXT_MAX.name) }), el('span', { class: 'sub' }, sel)));
    tr.appendChild(el('td', { class: 'msg', colspan: String(1 + P.NM + 6 + 1), text: '← 実施項目を入れると行になります（日付・担当はそのあと入れます）。' }));
    return tr;
  }
  var blankST = null;
  function blankStepInput() { clearTimeout(blankST); blankST = setTimeout(function () { tryAddStep(false); }, 700); }
  function tryAddStep() {
    clearTimeout(blankST);
    var nmI = $('#nsName'); if (!nmI || R.addingStep) return;
    var name = cleanText(nmI.value); if (!name) return;
    if (name.length > P.STEP_TEXT_MAX.name) { pop(nmI, '実施項目は ' + P.STEP_TEXT_MAX.name + ' 字までです'); return; }
    var dsel = $('#nsDept'), dfix = $('#nsDeptFix'); var dept = dsel ? dsel.value : dfix ? dfix.getAttribute('data-dept') : '';
    var body = { opId: R.blankStepOp || (R.blankStepOp = newOpId()), dept: dept, name: name };
    R.addingStep = true;
    enqueue(function () { return R.api('addStep', body); }).then(function (r) {
      R.addingStep = false;
      if (!r.ok) { pop(nmI, r.message || '足せませんでした'); return; }
      R.blankStepOp = null;
      var s = r.item; if (!R.stepById[s.id]) { R.D.steps.push(s); R.stepById[s.id] = s; }
      var blank = $('#tStep tr.blank'); var row = stepRow(s);
      if (blank) blank.parentNode.insertBefore(row, blank); else $('#tStep tbody').appendChild(row);
      nmI.value = ''; renderSide(); renderNow();
      var first = row.querySelector('input[data-sf="pf"]'); if (first) first.focus();
      pop(row.firstChild, '足しました。準備・実行の日付を入れます。', true);
    }, function (e) { R.addingStep = false; pop(nmI, e.message || '足せませんでした'); });
  }

  // =================================================================== Excel を落とす
  var tplBytes = null, tplLoading = null;
  function getTemplate() { // ひな型は、部品の JSON（XML の字のまま）から、その場で xlsx に組む（組んだ物は覚えておく）
    if (tplBytes) return Promise.resolve(tplBytes);
    if (tplLoading) return tplLoading;
    tplLoading = fetch('xlsx/plan_template.parts.json', { cache: 'no-cache', credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw null; return r.json(); })
      .then(function (parts) { return root.YakuinZip.writeZip(P.templateFiles(parts)); })
      .then(function (b) { tplBytes = b; return b; }, function (e) { tplLoading = null; if (e && e.userMessage) throw e; throw userErr('ひな型を読めません。通信を確かめて、もう一度お試しください。'); });
    return tplLoading;
  }
  function stamp() { var d = new Date(); return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2); }
  function exportExcel() {
    var btn = $('#xOut'); flushAll();
    var mine = function (x) { return inDept(x) && (R.dept !== '全部門' || me().role !== 'buyer' || canWrite(x.dept)); };
    var items = R.D.items.filter(mine), steps = R.D.steps.filter(mine);
    if (!items.length && !steps.length) { pop(btn, '落とせる行がありません'); return; }
    var w = btnWait(btn, '作っています…'); var t0 = performance.now();
    var label = R.dept !== '全部門' ? R.dept : (me().role === 'buyer' ? me().write.join('・') : '全部門');
    var rows = items.map(function (it) { return { id: it.id, ver: it.ver, dept: it.dept, area: areaOf(it), cat: catLabel(it), jan: it.jan, name: it.name, maker: it.maker, spec: it.spec, price: it.price, cost: it.cost, loss: it.loss, months: it.months.slice() }; });
    getTemplate().then(function (tpl) { return P.writePlanBook(root.BumonBook, root.YakuinXlsx, tpl, rows, { year: year(), title: '上位単品の年間販売計画（' + meta().label + '・' + label + '）', steps: steps }); }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      var a = el('a', { href: URL.createObjectURL(blob), download: '計画_' + meta().label + '_' + label + '_' + stamp() + '.xlsx' });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      w.end(); R.perf.download = performance.now() - t0; R.lastDownload = bytes;
      pop(btn, '落としました（単品 ' + rows.length + '・段取り ' + steps.length + '）。書いたら「Excel を上げる」で入れます。', true);
    }).catch(function (e) { w.end(); pop(btn, '落とせませんでした: ' + (e.userMessage || 'もう一度お試しください。')); });
  }

  // =================================================================== Excel を上げる（見比べてから入れる）
  function closeStage() { R.stage = null; if (R.stageEl) clear(R.stageEl); }
  async function upload(file) {
    flushAll();
    var st = R.stageEl; clear(st); R.stage = null;
    var box = el('div', { class: 'stage', id: 'stageBox' }); st.appendChild(box);
    var w = waitIn(box, '読んでいます…'); var t0 = performance.now(); var X = root.YakuinXlsx;
    try {
      var prob = P.checkUpload(file.name, file.size); if (prob) throw userErr(prob);
      var bytes = new Uint8Array(await file.arrayBuffer());
      prob = P.checkUpload(file.name, file.size, P.zipScan(bytes)); if (prob) throw userErr(prob);
      var book; try { book = await X.openBook(bytes); } catch (e) { throw userErr('Excel として読めませんでした（画面で落とした Excel を使ってください）。'); }
      var grids = P.gridsOf(X, book);
      var rp = P.readPlanGrid(grids.plan), rs = P.readStepGrid(grids.steps);
      if (rp.problems.length && (rs.none || rs.problems.length)) throw userErr(rp.problems.concat(rs.problems).join(' '));
      if (rp.year && rp.year !== year()) throw userErr('年度が違います（Excel: ' + rp.year + '年度・いま: ' + meta().label + '）。画面から落とし直してください。');
      w.end(); w = waitIn(box, 'いまの中身と見比べています…');
      await queue;                                     // 自分の保存が終わってから、いまの中身を受け取る
      var fresh = await R.api('getPlan', {});
      var same = fresh.meta.year === year() && sigOf(fresh) === sigOf(R.D);   // 中身が同じなら、表は描き直さない（見比べだけ出す）
      if (!same) setData(fresh);
      w.end();
      R.stage = { name: file.name, rp: rp, rs: rs, opId: newOpId(), note: '' };
      buildDiff(); if (same) showStage(); else render();
      R.perf.upload = performance.now() - t0;
      var sb = $('#stageBox'); if (sb) sb.scrollIntoView({ block: 'nearest' });
    } catch (e) {
      w.end(); clear(box);
      box.appendChild(el('h3', { class: 'bad', text: '上げた Excel を入れられません' }));
      box.appendChild(el('p', { class: 'note', text: e.userMessage || (e.code ? e.message : '上げた Excel を読めませんでした（画面で落とした Excel を使ってください）。') }));
      box.appendChild(el('div', { class: 'acts' }, el('button', { type: 'button', class: 'btn', text: '閉じる', on: { click: closeStage } })));
    }
  }
  function buildDiff() {
    var S = R.stage, D = R.D;
    S.plan = S.rp.problems.length ? [] : P.diffImport(S.rp.rows, { items: D.items, meta: D.meta, me: D.me }, S.rp.exported);
    S.steps = S.rs.none || S.rs.problems.length ? [] : P.diffSteps(S.rs.rows, { steps: D.steps, me: D.me, year: D.meta.year }, S.rs.exported);
    S.take = {}; S.stake = {};
    S.plan.forEach(function (d, i) { if (d.kind === 'remove') S.take[i] = true; if (d.kind === 'removeConflict') S.take[i] = false; });
    S.steps.forEach(function (d, i) { if (d.kind === 'remove') S.stake[i] = true; if (d.kind === 'removeConflict') S.stake[i] = false; });
  }
  function sigOf(d) { return d.items.map(function (x) { return x.id + ':' + x.ver; }).join(',') + '|' + d.steps.map(function (x) { return x.id + ':' + x.ver; }).join(','); }
  function verMap(d) { var m = Object.create(null); d.items.forEach(function (x) { m[x.id] = x.ver; }); d.steps.forEach(function (x) { m['s' + x.id] = x.ver; }); return m; }
  /** 入れたあと: 変わった行だけ描き直す・無くなった行を外す・足した行を空いた行の前へ（表を丸ごと描き直さない） */
  function patchRows(oldVer) {
    renderSide(); renderNow(); clear(R.stageEl);
    var isPlan = R.view === 'plan', tb = $(isPlan ? '#tPlan tbody' : '#tStep tbody');
    if (!tb) { render(); return; }
    var list = isPlan ? filteredItems() : filteredSteps(), key = isPlan ? 'id' : 'sid', pre = isPlan ? '' : 's';
    if (isPlan && list.some(function (x) { return x.of; })) { render(); return; }
    var byId = isPlan ? R.byId : R.stepById, build = isPlan ? planRow : stepRow, seen = Object.create(null);
    $$('tr[data-' + key + ']', tb).forEach(function (tr) {
      var id = tr.getAttribute('data-' + key), x = byId[id]; seen[id] = 1;
      if (!x || list.indexOf(x) < 0) tb.removeChild(tr);
      else if (oldVer[pre + id] !== x.ver) tb.replaceChild(build(x), tr);
    });
    var blank = $('tr.blank', tb);
    list.forEach(function (x) { if (!seen[x.id]) { var row = build(x); if (blank) tb.insertBefore(row, blank); else tb.appendChild(row); } });
    if (isPlan) { R.shown = list; updateTotals(); var h = $('#planHint'); if (h) h.textContent = hintText(list.length, '品'); }
    else { var h2 = $('#stepHint'); if (h2) h2.textContent = hintText(list.length, '項目'); }
  }
  var KIND = { add: ['足す', 'k-add'], change: ['変わる', 'k-change'], remove: ['消える', 'k-remove'], removeConflict: ['消える（画面で後から直した）', 'k-conflict'], conflict: ['画面で後から直した', 'k-conflict'], bad: ['入れない', 'k-bad'], same: ['同じ', 'k-same'] };
  function sendCount() {
    var S = R.stage, n = 0;
    function cnt(diff, take) { diff.forEach(function (d, i) { if (d.kind === 'add' || d.kind === 'change') n++; else if ((d.kind === 'conflict' || d.kind === 'remove' || d.kind === 'removeConflict') && take[i]) n++; }); }
    cnt(S.plan, S.take); cnt(S.steps, S.stake);
    return n;
  }
  function dateText(v) { return v ? P.dateLabel(v) + '（' + v.slice(0, 4) + '）' : '空'; }
  function whatCell(d, isStep) {
    var td = el('td', { class: 'w' });
    if (d.kind === 'bad') { td.appendChild(el('span', { class: 'bad', text: d.reason })); return td; }
    if (d.kind === 'remove' || d.kind === 'removeConflict') { td.appendChild(document.createTextNode(isStep ? '足した段取りの行を消します' : '計画の行を消します（Excel に無い）')); return td; }
    if (d.kind === 'add') {
      td.appendChild(document.createTextNode(isStep ? '新しい段取り（' + d.next.dept + '）' : '新しい単品（' + d.next.dept + '・JAN ' + d.next.jan + '・年度の計 ' + P.fmt(P.sum(d.next.months, P.OPS_FROM, P.NM)) + '）'));
      return td;
    }
    d.fields.forEach(function (f, i) {
      if (i) td.appendChild(document.createTextNode('・'));
      var a, b, lab;
      if (isStep) { lab = P.STEP_FIELDS[f]; a = d.item[f] || ''; b = d.next[f] || ''; if (PAIR[f]) { a = dateText(a); b = dateText(b); } else { a = a || '空'; b = b || '空'; } }
      else if (/^m\d+$/.test(f)) { var m = Number(f.slice(1)); lab = P.PERIOD[m].label; a = P.fmt(d.item.months[m] || 0); b = P.fmt(d.next.months[m]); }
      else { lab = fieldLabel(f); a = d.item[f] === null || d.item[f] === undefined || d.item[f] === '' ? '空' : String(d.item[f]); b = d.next[f] === null || d.next[f] === undefined || d.next[f] === '' ? '空' : String(d.next[f]); }
      td.appendChild(document.createTextNode(lab + ' ' + a + ' → ')); td.appendChild(el('b', { text: b }));
    });
    return td;
  }
  function stageSection(title, diff, take, isStep, key) {
    var n = { add: 0, change: 0, remove: 0, conflict: 0, bad: 0, same: 0 };
    diff.forEach(function (d) { n[d.kind === 'removeConflict' ? 'remove' : d.kind]++; });
    var box = el('div', { 'data-sec': key });
    box.appendChild(el('h4', { text: title }));
    var sum = el('div', { class: 'sum' });
    [['add', '足す'], ['change', '変わる'], ['remove', '消える'], ['conflict', '画面で後から直した'], ['bad', '入れない'], ['same', '同じ']].forEach(function (x) { sum.appendChild(el('span', { class: 'k-' + x[0] + (x[0] === 'remove' ? '' : '') }, x[1] + ' ', el('b', { text: String(n[x[0]]) }))); });
    box.appendChild(sum);
    var rows = []; diff.forEach(function (d, i) { if (d.kind !== 'same') rows.push(i); });
    if (!rows.length) return box;
    var tb = el('tbody');
    rows.slice(0, 400).forEach(function (i) {
      var d = diff[i]; var name = d.item ? d.item.name : d.next ? d.next.name : (d.name || '');
      var choose = el('td', { class: 'l' });
      if (d.kind === 'conflict' || d.kind === 'remove' || d.kind === 'removeConflict') {
        var nameG = key + i; var yes = d.kind === 'conflict' ? 'Excel にする' : '消す', no = d.kind === 'conflict' ? '画面のまま' : '残す';
        [[no, false], [yes, true]].forEach(function (o) {
          var r = el('input', { type: 'radio', name: nameG, 'data-i': String(i), 'data-key': key, value: o[1] ? '1' : '0' }); r.checked = !!take[i] === o[1];
          choose.appendChild(el('label', { style: { marginRight: '10px', whiteSpace: 'nowrap' } }, r, ' ' + o[0]));
        });
      } else choose.textContent = d.kind === 'bad' ? '入れない' : 'Excel にする';
      tb.appendChild(el('tr', null, el('td', { class: 'stick l num', text: d.rowNo ? String(d.rowNo) : '—' }), el('td', { class: 'l ' + KIND[d.kind][1], text: KIND[d.kind][0] }), el('td', { class: 'l', text: name }), whatCell(d, isStep), choose));
    });
    var tbl = el('table', { class: 'g' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: 'Excel の行' }), el('th', { class: 'l', text: 'どうなる' }), el('th', { class: 'l', text: isStep ? '実施項目' : '品名' }), el('th', { class: 'l', text: '変わる所（いま → Excel）' }), el('th', { class: 'l', text: 'どちらにするか' }))), tb);
    box.appendChild(el('div', { class: 'tbl-wrap' }, tbl));
    if (rows.length > 400) box.appendChild(el('p', { class: 'note hint', text: 'ほか ' + (rows.length - 400) + ' 行（入れるときは全部入ります）' }));
    return box;
  }
  function showStage() {
    var S = R.stage, st = R.stageEl; if (!st) return; clear(st); if (!S) return;
    var box = el('div', { class: 'stage', id: 'stageBox' });
    box.appendChild(el('h3', { text: '上げた Excel の見比べ（まだ入れていません）・' + S.name }));
    var notes = [];
    if (S.note) notes.push(S.note);
    if (S.rp.oldForm) notes.push('前の形（4〜翌3月の12か月）の Excel です。1〜3月は変えません。');
    if (S.rp.ignored && S.rp.ignored.length) notes.push('決まった列ではないので読みません: ' + S.rp.ignored.slice(0, 8).join('・'));
    if (S.rs.none) notes.push('段取りのシートがありません（前のひな型）。計画だけを見比べます。');
    S.rp.problems.concat(S.rs.problems || []).forEach(function (p) { notes.push(p); });
    notes.forEach(function (t) { box.appendChild(el('p', { class: 'note', text: t })); });
    if (!S.rp.problems.length) box.appendChild(stageSection('計画', S.plan, S.take, false, 'p'));
    if (!S.rs.none && !S.rs.problems.length) box.appendChild(stageSection('段取り', S.steps, S.stake, true, 's'));
    var n = sendCount();
    var acts = el('div', { class: 'acts' });
    if (n) acts.appendChild(el('button', { type: 'button', class: 'btn pri', id: 'stGo', text: 'この内容で入れる（' + n + ' 行）' }));
    else acts.appendChild(el('span', { class: 'hint', text: '入れる行はありません（全部同じか、入れない行だけ）。' }));
    acts.appendChild(el('button', { type: 'button', class: 'btn', id: 'stClose', text: 'やめる' }));
    acts.appendChild(el('span', { class: 'hint', text: '「画面で後から直した」は、落としたあとに画面で直した行です。どちらにするか選びます。' }));
    box.appendChild(acts);
    st.appendChild(box);
    box.addEventListener('change', function (e) {
      var r = e.target; if (r.type !== 'radio') return;
      (r.getAttribute('data-key') === 's' ? S.stake : S.take)[Number(r.getAttribute('data-i'))] = r.value === '1';
      var b = $('#stGo'), c = sendCount(); if (b) b.textContent = 'この内容で入れる（' + c + ' 行）';
    });
    $('#stClose').addEventListener('click', closeStage);
    var go = $('#stGo'); if (go) go.addEventListener('click', function () { applyStage(go); });
  }
  function applyStage(btn) {
    var S = R.stage; var w = btnWait(btn, '入れています…'); var t0 = performance.now();
    var body = P.importBody(S.plan, S.take, year(), S.opId, S.steps, S.stake);
    enqueue(function () { return R.api('applyImport', body); }).then(function (r) {
      w.end();
      if (r && r.ok) {
        var oldVer = verMap(R.D);
        R.D.items = r.items; R.D.steps = r.steps; setData(R.D);
        R.stage = null; patchRows(oldVer); R.perf.apply = performance.now() - t0;
        var sc = r.stepCounts || { added: 0, changed: 0, removed: 0 };
        var box = el('div', { class: 'stage', id: 'stageBox' },
          el('h3', { class: 'good', text: '入れました' }),
          el('p', { class: 'note', text: '計画: 足した ' + r.added + '・変えた ' + r.changed + '・消した ' + r.removed + '　段取り: 足した ' + sc.added + '・変えた ' + sc.changed + '・消した ' + sc.removed + '（だれがいつ何を直したかは記録に残ります）' }),
          el('div', { class: 'acts' }, el('button', { type: 'button', class: 'btn', text: '閉じる', on: { click: closeStage } })));
        R.stageEl.appendChild(box);
      } else if (r && r.conflict) {
        return R.api('getPlan', {}).then(function (fresh) { setData(fresh); S.opId = newOpId(); buildDiff(); S.note = (r.message || '見比べた後に、ほかの人が直した行があります。') + ' いまの中身で見比べ直しました。'; R.stage = S; render(); });
      } else pop(btn, (r && r.message) || '入れられませんでした');
    }, function (e) { w.end(); pop(btn, e.message || '入れられませんでした（もう一度押しても、二重には入りません）'); });
  }

  // =================================================================== 管理（管理者だけ・窓口も毎回確かめる）
  function renderAdmin() {
    if (!me().admin) { R.view = 'plan'; renderPlan(); return; }
    R.el.appendChild(el('div', { class: 'tools' }, el('h2', { text: '管理（管理者だけ）' }), el('span', { class: 'hint', text: '使う人の登録・計画の年度・候補の取り込み・記録' })));
    var grid = el('div', { class: 'adm' });
    var cRole = el('div', { class: 'card', id: 'admRoles' }, el('h3', { text: '使う人の登録' }));
    var cYear = el('div', { class: 'card', id: 'admYear' }, el('h3', { text: '計画の年度' }));
    var cLog = el('div', { class: 'card', id: 'admLog' }, el('h3', { text: '記録（新しい順・300 行まで）' }));
    var cCand = el('div', { class: 'card', id: 'admCand' });
    grid.appendChild(cRole); grid.appendChild(cYear); R.el.appendChild(grid);
    R.el.appendChild(el('div', { style: { height: '14px' } })); R.el.appendChild(cCand);
    if (root.KeikakuCand) root.KeikakuCand.adminCard(cCand, ctx());
    R.el.appendChild(el('div', { style: { height: '14px' } })); R.el.appendChild(cLog);
    var tok = R.token;
    var w1 = waitIn(cRole, '読み込み中…'), w2 = waitIn(cLog, '読み込み中…');
    Promise.all([R.api('getAdmin', {}), R.api('getLog', { limit: 300 })]).then(function (x) {
      w1.end(); w2.end(); if (tok !== R.token) return;
      R.admin = x[0]; adminRoles(cRole); adminYear(cYear); adminLog(cLog, x[1]);
      R.renderDone = true; if (R.hooks.onRendered) R.hooks.onRendered('admin');
    }, function (e) { w1.end(); w2.end(); cRole.appendChild(el('p', { class: 'bad', text: e.message })); });
  }
  function adminRoles(card) {
    clear(card); card.appendChild(el('h3', { text: '使う人の登録' }));
    var email = el('input', { type: 'email', id: 'arEmail', placeholder: '会社のメール', 'aria-label': '登録するメール', autocomplete: 'off' });
    var chips = el('span', { class: 'chips', role: 'group', 'aria-label': 'バイヤーの部門' }, R.admin.depts.map(function (d) { return el('button', { type: 'button', class: 'chip', 'data-d': d, 'aria-pressed': 'false', text: d }); }));
    var go = el('button', { type: 'button', class: 'btn pri', id: 'arGo', text: '登録する' });
    card.appendChild(el('div', { class: 'form' }, email, go));
    card.appendChild(el('div', { class: 'form' }, el('span', { class: 'hint', text: '担当の部門（押して選ぶ）' }), chips));
    card.appendChild(el('p', { class: 'hint', text: '登録するのは、計画を書くバイヤーだけです。見るだけの人は登録が要りません（会社のアカウントの全員が見られます）。' }));
    chips.addEventListener('click', function (e) { var b = e.target.closest('button.chip'); if (!b) return; var on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on); });
    go.addEventListener('click', function () {
      var depts = $$('button.chip.on', chips).map(function (b) { return b.getAttribute('data-d'); });
      var w = btnWait(go, '登録しています…');
      R.api('setRole', { email: email.value, role: 'buyer', depts: depts }).then(function (r) { w.end(); R.admin.roles = r.roles; drawRoles(); email.value = ''; pop(go, '登録しました（次の操作から効きます）。', true); }, function (e) { w.end(); pop(go, e.message); });
    });
    var tb = el('tbody');
    card.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tRoles' }, el('thead', null, el('tr', null, el('th', { class: 'stick l', text: 'メール' }), el('th', { class: 'l', text: '役割' }), el('th', { class: 'l', text: '部門' }), el('th', { class: 'l', text: '直した時刻' }), el('th', { text: '外す' }))), tb)));
    function drawRoles() {
      clear(tb);
      R.admin.roles.forEach(function (r) {
        tb.appendChild(el('tr', { 'data-email': r.email }, el('td', { class: 'stick l', text: r.email }), el('td', { class: 'l', text: r.role === 'buyer' ? 'バイヤー' : '閲覧（登録は要りません）' }), el('td', { class: 'l', text: (r.depts || []).join('・') }), el('td', { class: 'l', text: r.at || '' }), el('td', null, el('button', { type: 'button', class: 'rm', text: '外す' }))));
      });
      if (!R.admin.roles.length) tb.appendChild(el('tr', null, el('td', { class: 'stick l', colspan: '5', text: 'まだ登録がありません（管理者はスクリプト プロパティで決まります）。' })));
    }
    tb.addEventListener('click', function (e) {
      var b = e.target.closest('button.rm'); if (!b) return;
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'もう一度押すと外す'; b._t = setTimeout(function () { b.classList.remove('armed'); b.textContent = '外す'; }, 4000); return; }
      clearTimeout(b._t); b.disabled = true;
      R.api('removeRole', { email: b.closest('tr').getAttribute('data-email') }).then(function (r) { R.admin.roles = r.roles; drawRoles(); }, function (e) { b.disabled = false; pop(b, e.message); });
    });
    drawRoles();
  }
  function adminYear(card) {
    clear(card); card.appendChild(el('h3', { text: '計画の年度' }));
    var sel = el('select', { id: 'ayYear', 'aria-label': '計画の年度' }, R.admin.years.map(function (y) { return el('option', { value: String(y), text: y + '年度（' + y + '年1月〜' + (y + 1) + '年3月）' }); }));
    sel.value = String(R.admin.year);
    var go = el('button', { type: 'button', class: 'btn', id: 'ayGo', text: 'この年度にする' });
    card.appendChild(el('div', { class: 'form' }, sel, go));
    card.appendChild(el('p', { class: 'hint', text: '替えると、全員の画面がその年度の表になります（前の年度の行は消えません）。' }));
    go.addEventListener('click', function () {
      if (Number(sel.value) === R.admin.year) { pop(go, 'いまの年度です', true); return; }
      if (!go.classList.contains('armed')) { go.classList.add('armed', 'del'); go.textContent = 'もう一度押すと替える'; go._t = setTimeout(function () { go.classList.remove('armed', 'del'); go.textContent = 'この年度にする'; }, 4000); return; }
      clearTimeout(go._t); go.classList.remove('armed', 'del'); var w = btnWait(go, '替えています…');
      R.api('setYear', { year: Number(sel.value) }).then(function () { return R.api('getPlan', {}); }).then(function (fresh) { w.end(); setData(fresh); R.admin.year = fresh.meta.year; render(); }, function (e) { w.end(); pop(go, e.message); });
    });
  }
  function adminLog(card, log) {
    clear(card); card.appendChild(el('h3', { text: '記録（新しい順・300 行まで・全部で ' + log.total + ' 行）' }));
    var tb = el('tbody');
    log.rows.forEach(function (r) { tb.appendChild(el('tr', null, el('td', { class: 'stick l', text: r.at }), el('td', { class: 'l', text: r.email }), el('td', { class: 'l', text: r.op }), el('td', { class: 'l', text: r.dept }), el('td', { class: 'l', text: r.name }), el('td', { class: 'l', text: r.field }), el('td', { class: 'l', text: r.before }), el('td', { class: 'l', text: r.after }))); });
    card.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'g', id: 'tLog' }, el('thead', null, el('tr', null, ['時刻', 'メール', '操作', '部門', '品名・項目', '欄', '前', '後'].map(function (h, i) { return el('th', { class: (i ? '' : 'stick ') + 'l', text: h }); }))), tb)));
  }

  // =================================================================== 入口
  function bindOnce() {
    var E = R.els;
    var qt = null;
    E.q.addEventListener('input', function () { clearTimeout(qt); qt = setTimeout(function () { flushAll(); R.q = E.q.value; if (R.view !== 'admin') render(); }, 150); });
    E.side.addEventListener('click', function (e) {
      var a = e.target.closest('a'); if (!a) return; e.preventDefault();
      if (a.getAttribute('aria-disabled') === 'true') return;
      if (a.dataset.view) go(a.dataset.view);
      else if (a.dataset.dept) { flushAll(); R.dept = a.dataset.dept; if (root.KeikakuCand) root.KeikakuCand.sideDept(); if (root.KeikakuAlloc) root.KeikakuAlloc.sideDept(); if (R.view === 'admin') go('plan'); else render(); }
      if (R.hooks.onNavigate) R.hooks.onNavigate();
    });
    E.now.addEventListener('click', function (e) { if (e.target.closest('#nowChk')) { flushAll(); R.only = 'check'; if (R.view === 'plan') render(); else go('plan'); return; } if (e.target.closest('#nowGo')) { R.stepFilter = 'month'; if (R.view === 'steps') render(); else go('steps'); } });
    E.back.addEventListener('click', function () { if ((history.state || {}).d > 0) history.back(); });
    E.top.addEventListener('click', toTop);
    window.addEventListener('popstate', onPop);
    window.addEventListener('beforeunload', function (e) { if (unsaved()) { flushAll(); e.preventDefault(); e.returnValue = ''; } });
  }
  function mount(o) {
    if (R) { udClear(); if (o.data.me.email !== me().email) { R.dept = firstDept(o.data); R.stage = null; if (root.KeikakuCand) root.KeikakuCand.forget(); if (root.KeikakuAlloc) root.KeikakuAlloc.forget(); } setData(o.data); render(); return api; }      // ログインし直した（人が替わったかもしれない）＝元に戻すは忘れる
    R = { api: o.api, els: o.els, el: o.els.room, hooks: o.hooks || {}, now: o.now || new Date(), D: null, view: 'plan', dept: firstDept(o.data), area: '全部', only: 'all', q: '', keys: Object.create(null), stepFilter: 'all', stage: null, token: 0, timers: new Set(), perf: {}, renderDone: false };
    setData(o.data);
    var hv = (location.hash || '').slice(1);
    if (/^(mis|fix|link)$/.test(hv) && root.KeikakuCand) { root.KeikakuCand.go(hv); hv = 'cand'; }   // 候補の中の見方は #mis などでも開ける
    R.view = validView(hv) ? hv : 'plan';
    history.replaceState({ v: R.view, d: 0 }, '', location.pathname + location.search + '#' + R.view);
    bindOnce(); navState();
    if (root.KeikakuHelp) root.KeikakuHelp.init({ extra: helpExtra });
    saveState('', '✓ 保存済み');
    render();
    // ひな型の用意と探す鍵は、最初の表を描き終えてから手の空いた間に（renderRows の終わり）
    return api;
  }
  var api = {
    mount: mount, jump: jump, flush: flushAll, unsaved: unsaved,
    state: function () { return R; }, pending: function () { return pending; },
    undoState: function () { return { undo: UD.undo.length, redo: UD.redo.length }; },
    el: el, clear: clear
  };
  root.KeikakuRoom = api;
})(typeof self !== 'undefined' ? self : this);
