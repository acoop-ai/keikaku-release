// 店への割り振りの計算（段2-1・0.3.0）。画面と窓口で同じ物を使う: 直したら node tools/sync_alloc.js（Code.gs の写しを入れ替える）。
//   持つのは3つだけ: 全店の月の数（計画の行）・店の割合 w・手で直した数 fx。店の数はいつもここから計算する（2か所に持たない）。
//   行: { months: [15], w: { 店番号: 直近12か月の数量 }, wf: 'i'（品）|'c'（分類）|'e'（同じ数）, fx: { 月の番号: { 店番号: 数 } } }
//   配り方は、数を1つずつ「割合÷(2n+1)」の大きい店へ渡す方法（Webster）。1店を固定して抜いても、残りの店の数は1つも変わらない。
(function (root) {
  'use strict';
  var NM = 15, MAX_QTY = 9999999;
  var LOW = 'LOW', FULL = 'FULL', BIG = 'BIG', STALE = 'STALE';
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function int(v) { var n = Math.round(Number(v)); return isFinite(n) && n > 0 ? Math.min(n, MAX_QTY) : 0; }
  /** 行に出てくる店（割合のある店＋手で直した店）を、店の並びの順に。order: { 店番号: 何番目 }（無い店は後ろ・番号の順） */
  function storesOf(row, order) {
    var seen = {}, out = [];
    function add(s) { if (!has(seen, s)) { seen[s] = 1; out.push(Number(s)); } }
    Object.keys(row.w || {}).forEach(function (s) { if (int(row.w[s])) add(s); });
    Object.keys(row.fx || {}).forEach(function (m) { Object.keys(row.fx[m]).forEach(add); });
    var at = function (s) { return has(order, s) ? order[s] : 1e6 + s; };
    return out.sort(function (a, b) { return at(a) - at(b); });
  }
  /** total を割合 ws（整数の並び）で分ける。足すと必ず total。同じ割合なら前の店から */
  function webster(total, ws) {
    var W = 0, i, n = [], s = 0;
    for (i = 0; i < ws.length; i++) W += ws[i];
    if (!W || !total) return ws.map(function () { return 0; });
    for (i = 0; i < ws.length; i++) {
      var t2 = 2 * total * ws[i], k = Math.floor((t2 / W + 1) / 2);
      while (k > 0 && (2 * k - 1) * W > t2) k--;                 // 小数の誤差で1つずれないように、整数で確かめる
      while (ws[i] && (2 * k + 1) * W <= t2) k++;
      n.push(k); s += k;
    }
    var b, j;
    while (s < total) { b = -1; for (j = 0; j < ws.length; j++) if (ws[j] && (b < 0 || ws[j] * (2 * n[b] + 1) > ws[b] * (2 * n[j] + 1))) b = j; n[b]++; s++; }
    while (s > total) { b = -1; for (j = 0; j < ws.length; j++) if (n[j] && (b < 0 || ws[j] * (2 * n[b] - 1) <= ws[b] * (2 * n[j] - 1))) b = j; n[b]--; s--; }
    return n;
  }
  /** その月の店の数 → { ok, q: { 店番号: 数 }, fixed: 手で直した数の計 }。合わないときは ok:false と code（LOW＝手で直した計より少ない・FULL＝残りを渡す店が無い） */
  function monthOf(row, m, order, st) {
    var total = int(row.months[m]), fx = (row.fx || {})[m] || {}, q = {}, free = [], ws = [], fixed = 0;
    (st || storesOf(row, order)).forEach(function (s) {
      if (has(fx, s)) { q[s] = int(fx[s]); fixed += q[s]; return; }
      q[s] = 0; var w = int((row.w || {})[s]); if (w) { free.push(s); ws.push(w); }
    });
    var rest = total - fixed;
    if (rest < 0) return { ok: false, code: LOW, q: q, fixed: fixed };
    if (rest > 0 && !free.length) return { ok: false, code: FULL, q: q, fixed: fixed };
    webster(rest, ws).forEach(function (n, i) { q[free[i]] = n; });
    return { ok: true, q: q, fixed: fixed };
  }
  function copyFx(fx) { var o = {}; Object.keys(fx || {}).forEach(function (m) { var a = {}, n = 0; Object.keys(fx[m]).forEach(function (s) { a[s] = fx[m][s]; n++; }); if (n) o[m] = a; }); return o; }
  function next(row, over) { var o = {}; Object.keys(row).forEach(function (k) { o[k] = row[k]; }); o.months = row.months.slice(); o.fx = copyFx(row.fx); Object.keys(over || {}).forEach(function (k) { o[k] = over[k]; }); return o; }
  function no(code, extra) { var o = { ok: false, code: code }; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }
  /** 全店の数を変える（手で直した店は動かない） */
  function setTotal(row, m, v, order) {
    var o = next(row); o.months[m] = int(v);
    var r = monthOf(o, m, order);
    return r.ok ? { ok: true, row: o } : no(r.code, { fixed: r.fixed });
  }
  /** 1店の数を直す → その店を固定・全店の数＝店の合計（残りの店は動かない）。before＝直す前に見えていた数（違えば STALE） */
  function setStore(row, m, s, v, before, order) {
    var r = monthOf(row, m, order); if (!r.ok) return no(r.code, { fixed: r.fixed });
    var cur = has(r.q, s) ? r.q[s] : 0; v = int(v);
    if (before !== undefined && int(before) !== cur) return cur === v && has((row.fx || {})[m], s) ? { ok: true, row: row, same: true } : no(STALE, { now: cur });
    var total = int(row.months[m]) - cur + v;
    if (total > MAX_QTY) return no(BIG);
    var o = next(row); o.months[m] = total; (o.fx[m] = o.fx[m] || {})[s] = v;
    return { ok: true, row: o };
  }
  /** 自動に戻す（全店の数はそのまま・配り直す）。s が null＝全部の店・months が null＝全部の月 */
  function unlock(row, s, months, order) {
    var o = next(row), bad = null;
    (months || Object.keys(o.fx).map(Number)).forEach(function (m) {
      if (!o.fx[m]) return;
      if (s === null) delete o.fx[m]; else { delete o.fx[m][s]; if (!Object.keys(o.fx[m]).length) delete o.fx[m]; }
      var r = monthOf(o, m, order); if (!r.ok) bad = bad || r;
    });
    return bad ? no(bad.code, { fixed: bad.fixed }) : { ok: true, row: o };
  }
  /** エリアの月の数＝そのエリアの店の合計 → { エリア: [15] }（足すと全店の数） */
  function byArea(row, areaOf, order) {
    var out = {}, st = storesOf(row, order);
    for (var m = 0; m < NM; m++) {
      var r = monthOf(row, m, order, st);
      for (var i = 0; i < st.length; i++) { var a = areaOf[st[i]] || ''; if (!out[a]) { out[a] = []; for (var j = 0; j < NM; j++) out[a].push(0); } out[a][m] += r.q[st[i]]; }
    }
    return out;
  }
  /** 店の割合を決める: 品の直近12か月 → 無ければ分類 → 無ければ同じ数ずつ。閉じた店・エリアの外の店は入れない */
  function weightsFrom(itemSt, classSt, stores, area) {
    var pick = function (src) { var o = {}, n = 0; stores.forEach(function (x) { if (x.closed || (area && x.area !== area)) return; var v = src === 1 ? 1 : int((src || {})[x.no]); if (v) { o[x.no] = v; n++; } }); return n ? o : null; };
    var w = pick(itemSt); if (w) return { w: w, wf: 'i' };
    w = pick(classSt); if (w) return { w: w, wf: 'c' };
    return { w: pick(1) || {}, wf: 'e' };
  }
  /** 合わなくなった月の手直しを外す（行がエリアへ移って、残りを渡す店が無くなったときなど）→ { row, dropped: [月の番号] } */
  function repair(row, order) {
    var o = next(row), d = [];
    for (var m = 0; m < NM; m++) if (!monthOf(o, m, order).ok && o.fx[m]) { delete o.fx[m]; d.push(m); }
    return { row: o, dropped: d };
  }
  /** エリアの行を1つにまとめる（数・割合・手直しを足し合わせる。店は重ならない） */
  function merge(rows, over) {
    var o = next(rows[0], over); o.w = {}; o.fx = {}; o.wf = rows.every(function (r) { return r.wf === rows[0].wf; }) ? rows[0].wf : 'i';
    o.months = o.months.map(function (_, i) { return Math.min(MAX_QTY, rows.reduce(function (s, r) { return s + int(r.months[i]); }, 0)); });
    rows.forEach(function (r) {
      Object.keys(r.w || {}).forEach(function (s) { o.w[s] = r.w[s]; });
      Object.keys(r.fx || {}).forEach(function (m) { o.fx[m] = o.fx[m] || {}; Object.keys(r.fx[m]).forEach(function (s) { o.fx[m][s] = r.fx[m][s]; }); });
    });
    return o;
  }
  /** そのエリアの店だけの行にする。keepTotal=false なら、数もそのエリアの店の合計にする（店の数は1つも変わらない） */
  function cut(row, area, areaOf, keepTotal, order) {
    var o = next(row), mine = function (s) { return areaOf[s] === area; }, sums = keepTotal ? null : byArea(row, areaOf, order)[area];
    o.w = {}; Object.keys(row.w || {}).filter(mine).forEach(function (s) { o.w[s] = row.w[s]; });
    Object.keys(o.fx).forEach(function (m) { Object.keys(o.fx[m]).forEach(function (s) { if (!mine(s)) delete o.fx[m][s]; }); if (!Object.keys(o.fx[m]).length) delete o.fx[m]; });
    if (!keepTotal) o.months = sums || o.months.map(function () { return 0; });
    return o;
  }
  var api = { NM: NM, MAX_QTY: MAX_QTY, LOW: LOW, FULL: FULL, BIG: BIG, STALE: STALE, storesOf: storesOf, webster: webster, monthOf: monthOf, setTotal: setTotal, setStore: setStore, unlock: unlock,
    byArea: byArea, weightsFrom: weightsFrom, repair: repair, merge: merge, cut: cut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AllocCore = api;
})(typeof self !== 'undefined' ? self : this);
