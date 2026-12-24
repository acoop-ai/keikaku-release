// 計画の計算・Excel の読み書き・見比べ（画面と node の試験で同じ物を使う）。試作 proto/plan_core.js から、段1 で使う所だけを写して直した。
//   値の決まり（数の読み方・JAN・ロス率・日付）は窓口の gas/Code.gs と同じ。画面の確かめは目安で、窓口がもう一度確かめる。
//   粗利（計画）＝数量×（平均売価−納価）−売上×ロス率。お金の計は千円。
//   期間（PO 2026-12-16）: 1〜3月＋年度の4月〜翌3月＝15か月。どの月も同じ計画の月（0.2.1）。
//   計は2つ: 1〜3月の計・年度の計（4〜翌3月）。売上・粗利は年度の12か月だけ（年度の比べがずれないため）。
//   エリアの分（0.2.2）: 全社の1行の月の数を、前年のエリアの割合で分ける（splitByArea・エリアを足すと全社）。
(function (root) {
  'use strict';
  // 15か月の並び（窓口の PERIOD・ひな型 tools/make_template.py と同じ）。i: 月の番号（m0〜m14）
  var PERIOD = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map(function (m, i) {
    return { i: i, m: m, yOff: i >= 12 ? 1 : 0, prep: i < 3, label: i >= 12 ? '翌' + m + '月' : m + '月' };   // prep＝年度の前の 1〜3月（計を分けるだけ）
  });
  var NM = PERIOD.length, OPS_FROM = 3;
  var CREDIT = '生成物の作成にAIを利用しています。';
  // 部門の色の写し（正＝_共通\部門の色\dept_colors.json のヒッスルの名前。手で直さない・tests/test_core.js が正と照らす）
  var DEPT_COLORS = {
    '農産': { bg: '#ecf6ee', accent: '#2f855a' }, '畜産': { bg: '#fbefe8', accent: '#a8552e' }, '水産': { bg: '#e6f3f4', accent: '#0e7c86' },
    '惣菜': { bg: '#fdf2df', accent: '#b7650b' }, '日配': { bg: '#f0edfa', accent: '#6a4fb6' }, 'グロッサリー': { bg: '#f3f2e0', accent: '#77701d' },
    'ベーカリー': { bg: '#f7f0e4', accent: '#8a6a3a' }
  };
  // 原価（納価）を候補から入れる部門（惣菜・惣菜から分けたベーカリー）。原価なしの印・値入率もこの部門だけ
  var COST_DEPTS = ['惣菜', 'ベーカリー'];

  // ---- 数 ----
  function sum(a, from, to) { var s = 0; for (var i = from || 0; i < (to === undefined ? a.length : to); i++) s += a[i] || 0; return s; }
  function fmt(n) { // 3けた区切り
    if (n === null || n === undefined || !isFinite(n)) return '';
    var neg = n < 0; var s = String(Math.round(Math.abs(n)));
    var out = ''; while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    return (neg ? '−' : '') + s + out;
  }
  function kyen(yen) { return yen === null || yen === undefined ? '' : fmt(yen / 1000); }
  function nfkc(s) { return String(s === null || s === undefined ? '' : s).normalize('NFKC'); }
  /** 数を読む。kind: 'qty'（空＝0・整数）・'yen'（空＝null・整数）・'loss'（空＝null・0〜100・小数1けた） → { ok, value, msg } */
  function readNum(v, kind) {
    var blank = kind === 'qty' ? 0 : null;
    if (v === null || v === undefined || v === '') return { ok: true, value: blank };
    var n;
    if (typeof v === 'number') n = v;
    else {
      var s = nfkc(v).replace(/[,\s円個%]/g, '');
      if (s === '') return { ok: true, value: blank };
      if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, msg: '0 以上の数で入れます' };
      n = Number(s);
    }
    if (!isFinite(n) || n < 0) return { ok: false, msg: '0 以上の数で入れます' };
    if (kind === 'loss') { if (n > 100) return { ok: false, msg: 'ロス率は 0〜100 で入れます' }; return { ok: true, value: Math.round(n * 10) / 10 }; }
    n = Math.round(n);
    if (n > 9999999) return { ok: false, msg: '大きすぎます（999万9999 まで）' };
    return { ok: true, value: n };
  }
  /** JAN: 8けたか13けた。確かめの数字が合う（店内の番号＝02・2 で始まる物は無くてよい） */
  function janOf(s) { return nfkc(s).replace(/[\s-]/g, ''); }
  function janOk(s) {
    s = janOf(s);
    if (!/^\d{8}$|^\d{13}$/.test(s)) return false;
    var d = s.split('').map(Number); var check = d.pop(); var t = 0;
    for (var i = d.length - 1, k = 0; i >= 0; i--, k++) t += d[i] * (k % 2 === 0 ? 3 : 1);
    return (10 - t % 10) % 10 === check || /^0?2/.test(s);
  }
  /** 行の計: qty＝年度の計（4〜翌3月）・jm＝1〜3月の計・売上（円）・粗利（円）は年度の12か月。売価・納価が無ければ null */
  function calc(it) {
    var ms = it.months || [];
    var qty = sum(ms, OPS_FROM, NM);
    var sales = it.price === null || it.price === undefined ? null : qty * it.price;
    var gross = sales === null || it.cost === null || it.cost === undefined ? null : qty * (it.price - it.cost) - sales * (it.loss || 0) / 100;
    return { qty: qty, jm: sum(ms, 0, OPS_FROM), sales: sales, gross: gross };
  }
  /**
   * 全社の1行を、エリアの分に分ける（0.2.2・PO 12/16）。月ごとに、前年のそのエリアの数の割合で分け、端数は余りの大きいエリアから（エリアを足すと全社と同じ）。
   * 前年がどのエリアも 0 の月は、前年の 15 か月の計の割合（それも 0 なら同じ数ずつ）。parts: [{ a, ly:[15] }]・vals: 15 の数 → { エリア: 15 の数 }
   */
  function splitByArea(parts, vals) {
    var out = {}, tot = parts.map(function (p) { return sum(p.ly || []); });
    parts.forEach(function (p) { out[p.a] = []; });
    for (var m = 0; m < NM; m++) {
      var v = Math.max(0, Math.round((vals && vals[m]) || 0));
      var w = parts.map(function (p) { return Math.max(0, (p.ly || [])[m] || 0); }), ws = sum(w);
      if (!ws) { w = tot.slice(); ws = sum(w); }
      if (!ws) { w = parts.map(function () { return 1; }); ws = parts.length; }
      var got = w.map(function (x) { return Math.floor(v * x / ws); });
      var rest = w.map(function (x, i) { return v * x / ws - got[i]; });
      var order = w.map(function (_, i) { return i; }).sort(function (i, j) { return (rest[j] - rest[i]) || (i - j); });
      for (var k = 0, left = v - sum(got); k < left; k++) got[order[k % order.length]] += 1;
      parts.forEach(function (p, i) { out[p.a].push(got[i]); });
    }
    return out;
  }
  /** 生鮮でロス率が空（橙で知らせる） */
  function lossMissing(it, fresh) { return !!fresh && (it.loss === null || it.loss === undefined || it.loss === ''); }

  // ---- 日付（段取り）: 'YYYY-MM-DD' の字で持つ。Excel の日付（通し番号）も読む ----
  var DAY = 86400000, EXCEL0 = Date.UTC(1899, 11, 30);
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function serialOf(s) { var p = String(s).split('-').map(Number); return (Date.UTC(p[0], p[1] - 1, p[2]) - EXCEL0) / DAY; }
  function dateOfSerial(n) { var t = new Date(EXCEL0 + Math.round(n) * DAY); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  /** 日付を読む → { ok, value（'YYYY-MM-DD' か ''）, msg }。year があれば 年度の前の年の7月〜次の年の6月 だけ */
  function readDate(v, year) {
    if (v === null || v === undefined || v === '') return { ok: true, value: '' };
    var s;
    if (typeof v === 'number') { if (!(v > 20000 && v < 80000)) return { ok: false, msg: '日付は 2027/2/8 の形で入れます' }; s = dateOfSerial(v); }
    else {
      var t = nfkc(v).trim().replace(/[（(][^）)]*[）)]$/, '').trim();
      if (t === '') return { ok: true, value: '' };
      t = t.replace(/[年月/.]/g, '-').replace(/日$/, '');
      var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
      if (!m) return { ok: false, msg: '日付は 2027/2/8 の形で入れます（年も入れます）' };
      var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      var dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { ok: false, msg: '無い日付です（' + t + '）' };
      s = ymd(y, mo, d);
    }
    if (year) {
      var lo = ymd(year - 1, 7, 1), hi = ymd(year + 1, 6, 30);
      if (s < lo || s > hi) return { ok: false, msg: '日付は ' + (year - 1) + '年7月〜' + (year + 1) + '年6月の間で入れます' };
    }
    return { ok: true, value: s };
  }
  function dateLabel(s) { if (!s) return ''; var p = s.split('-'); return Number(p[1]) + '/' + Number(p[2]); }

  // ---- いまはいつか（年度の前・1〜3月・年度の中）・今月の段取り ----
  /** → { kind: 'before'|'prep'|'ops'|'after', idx（15か月の何番目・外なら -1）, text } */
  function phaseOf(year, now) {
    var idx = (now.getFullYear() * 12 + now.getMonth()) - year * 12;
    var y = now.getFullYear(), m = now.getMonth() + 1;
    if (idx < 0) return { kind: 'before', idx: -1, text: '候補選びと計画づくりは、いまからできます。段取りの始まりは ' + year + '年1月（あと ' + (-idx) + ' か月）。' };
    if (idx < OPS_FROM) return { kind: 'prep', idx: idx, text: 'いまは ' + y + '年' + m + '月です（1〜3月の計画の月）。年度は ' + year + '年4月から。' };
    if (idx < NM) return { kind: 'ops', idx: idx, text: 'いまは年度の ' + (idx - OPS_FROM + 1) + ' か月目です（' + y + '年' + m + '月）。' };
    return { kind: 'after', idx: -1, text: 'この年度の期間（〜' + (year + 1) + '年3月）は終わりました。' };
  }
  /** 段取りの行が、15か月のどの月にかかるか → { prep: [i…], exec: [i…], std（日付が無く、標準の月で出した） } */
  function stepMonths(st, year) {
    function span(a, b) {
      if (!a && !b) return null;
      a = a || b; b = b || a; if (a > b) { var t = a; a = b; b = t; }
      var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
      var from = pa[0] * 12 + pa[1] - 1 - year * 12, to = pb[0] * 12 + pb[1] - 1 - year * 12, out = [];
      for (var i = Math.max(0, from); i <= Math.min(NM - 1, to); i++) out.push(i);
      return out;
    }
    var p = span(st.pf, st.pt), e = span(st.ef, st.et);
    if (p === null && e === null) return { prep: (st.prep || []).slice(), exec: (st.exec || []).slice(), std: true };
    return { prep: p || [], exec: e || [], std: false };
  }
  // ---- 段取りの帯（0.2.4）: 日付 ⇔ 帯の上の位置。月はどれも同じ幅（表の月の列にそろえる）・目は 1 日 ----
  function ymd(y, m, d) { return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d; }
  function daysIn(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function dayNo(s) { var p = String(s).split('-').map(Number); return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 864e5); }
  function dateOfNo(n) { var d = new Date(n * 864e5); return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  function addDays(s, n) { return dateOfNo(dayNo(s) + n); }
  /** 帯の期間（1月1日〜翌3月31日） */
  function bandRange(year) { return { from: ymd(year, 1, 1), to: ymd(year + 1, 3, 31) }; }
  /** 日付の位置（月の幅 w）。end＝その日の右の端。期間の外は端に寄せる */
  function xOfDate(s, year, w, end) {
    var p = String(s).split('-').map(Number), i = (p[0] - year) * 12 + p[1] - 1;
    if (i < 0) return 0;
    if (i >= NM) return NM * w;
    return (i + (p[2] - (end ? 0 : 1)) / daysIn(p[0], p[1])) * w;
  }
  /** 位置 → その位置の日（期間の中に寄せる） */
  function dateOfX(x, year, w) {
    var i = Math.max(0, Math.min(NM - 1, Math.floor(x / w)));
    var y = year + PERIOD[i].yOff, m = PERIOD[i].m, n = daysIn(y, m);
    return ymd(y, m, Math.max(1, Math.min(n, Math.floor((x - i * w) / w * n) + 1)));
  }
  /** 段取りの行の帯 → { prep: {from,to}|null, exec: …, std }。日付が無い標準の行は、目安の月の初めの日〜終わりの日（std） */
  function stepBars(st, year) {
    function bar(a, b) { if (!a && !b) return null; a = a || b; b = b || a; if (a > b) { var t = a; a = b; b = t; } return { from: a, to: b }; }
    var p = bar(st.pf, st.pt), e = bar(st.ef, st.et);
    if (p || e) return { prep: p, exec: e, std: false };
    function mon(list) {
      if (!list || !list.length) return null;
      var a = PERIOD[Math.min.apply(null, list)], b = PERIOD[Math.max.apply(null, list)];
      if (!a || !b) return null;
      return { from: ymd(year + a.yOff, a.m, 1), to: ymd(year + b.yOff, b.m, daysIn(year + b.yOff, b.m)) };
    }
    return { prep: mon(st.prep), exec: mon(st.exec), std: true };
  }
  /** 準備の終わりと実行の始まりが続いている（同じ日か次の日）なら、その間の日数（0・1）。ほかは -1 */
  function bandGap(bars) {
    if (!bars.prep || !bars.exec) return -1;
    var g = dayNo(bars.exec.from) - dayNo(bars.prep.to);
    return g === 0 || g === 1 ? g : -1;
  }
  /**
   * 帯を動かした後の帯。part＝'prep'|'exec'、how＝'move'（つかんだ所 grab〈位置〉のまま動かす）|'l'|'r'（端）|'edge'（準備と実行の境だけ）。
   * x＝帯の上の位置（月の幅 w）。期間の外へは出さない・開始は終了より後にしない・長さは動かしても同じ。
   * 日付の欄で期間の外（1月より前・翌3月より後）に入れた帯は、つかんでも端へ飛ばない（動かした日数だけずらす・0.2.7）。
   */
  function dragBars(b0, part, how, x, grab, year, w) {
    var rg = bandRange(year), lo = dayNo(rg.from), hi = dayNo(rg.to);
    var out = { prep: b0.prep && { from: b0.prep.from, to: b0.prep.to }, exec: b0.exec && { from: b0.exec.from, to: b0.exec.to }, std: b0.std };
    if (how === 'edge') {
      var gap = bandGap(b0); if (gap < 0) return out;
      var e0 = dayNo(dateOfX(x, year, w));
      e0 = Math.max(dayNo(b0.prep.from) + gap, Math.min(dayNo(b0.exec.to), e0));
      out.exec.from = dateOfNo(e0); out.prep.to = dateOfNo(e0 - gap);
      return out;
    }
    var b = out[part]; if (!b) return out;
    var f = dayNo(b.from), t = dayNo(b.to);
    if (how === 'move') {
      var len = t - f, nf = f + dayNo(dateOfX(x - grab, year, w)) - Math.max(f, lo);
      var mn = Math.min(lo, f), mx = Math.max(lo, hi - len, Math.min(f, hi));
      nf = Math.max(mn, Math.min(mx, nf));
      b.from = dateOfNo(nf); b.to = dateOfNo(nf + len);
    } else if (how === 'l') b.from = dateOfNo(Math.min(t, dayNo(dateOfX(x, year, w))));
    else if (how === 'r') b.to = dateOfNo(Math.max(f, dayNo(dateOfX(x, year, w))));
    return out;
  }
  /** 帯 → 書く日付の欄（前の値と違う欄だけ・目安の帯をつかんだときは、もう片方の目安も日付にする） → { dates, before } か null */
  function barDates(st, bars) {
    var d = {}, b = {}, n = 0;
    [['prep', 'pf', 'pt'], ['exec', 'ef', 'et']].forEach(function (x) {
      var bar = bars[x[0]]; if (!bar) return;
      [[x[1], bar.from], [x[2], bar.to]].forEach(function (kv) { var cur = st[kv[0]] || ''; if (cur !== kv[1]) { d[kv[0]] = kv[1]; b[kv[0]] = cur; n++; } });
    });
    return n ? { dates: d, before: b } : null;
  }
  /** 帯の字（6/1（月）〜6/30（火）・30日） */
  function barText(bar) {
    function md(s) { var p = s.split('-').map(Number); return p[1] + '/' + p[2] + '（' + '日月火水木金土'.charAt(new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()) + '）'; }
    return md(bar.from) + '〜' + md(bar.to) + '・' + (dayNo(bar.to) - dayNo(bar.from) + 1) + '日';
  }
  /** 今月（年度の前なら段取りの始まりの月）にかかる段取り → { idx, label, list, done, remain } */
  function stepsThisMonth(steps, year, now) {
    var ph = phaseOf(year, now);
    var idx = ph.kind === 'before' ? 0 : ph.idx;
    if (idx < 0) return { idx: -1, label: '', list: [], done: 0, remain: 0 };
    var list = steps.filter(function (st) { var mm = stepMonths(st, year); return mm.prep.indexOf(idx) >= 0 || mm.exec.indexOf(idx) >= 0; });
    var done = list.filter(function (st) { return st.status === '済み'; }).length;
    var p = PERIOD[idx];
    return { idx: idx, label: (ph.kind === 'before' ? '段取りの始まり（' : '今月（') + (year + p.yOff) + '年' + p.m + '月）', list: list, done: done, remain: list.length - done };
  }

  // ---- Excel（計画のひな型）----
  //   計画: 1行目 A1「計画の年度」B1 年度（隠した列）・C1 表題。3行目: A3 落とした行の番号と版（消える行を見分ける）・L3/O3 1〜3月・年度の見出し。4行目: 見出し。5行目から: 単品。
  //         L〜N 1〜3月・O〜Z 4月〜翌3月・AA 年度の計・AB 売上計画・AD 1〜3月の計（式・読まない）
  //   段取り: 1行目 B1 年度・C1 表題。3行目: A3 落とした行の番号と版・M3/Y3 年。4行目: 見出し（M〜AA は月の初めの日）。5行目から: 実施項目
  var KEYS = ['id', 'ver', 'dept', 'cat', 'jan', 'name', 'maker', 'spec', 'price', 'cost', 'loss', 'area'];
  var HEADS = ['行の番号', '版', '部門', '分類', 'JAN', '品名', 'メーカー', '規格', '平均売価', '納価', 'ロス率', 'エリア'];
  var AREA_ALL = '全社', AREA_COL = 'AC';                                // エリア: JAN の品＝全社・インストアの品＝エリアの名前（0.2.0）
  /** インストアの品か（店で登録する番号: 02・2 で始まる・寺岡の 00 で始まる8桁）。窓口の isInstore_ と同じ */
  function isInstore(code) { var s = String(code || ''); return /^0?2/.test(s) || /^00\d{6}$/.test(s); }
  /** 分類の字（11・野菜・11 野菜）→ 一覧の1つ（無ければ null）。窓口の classOfText_ と同じ */
  function classOfText(cls, text) {
    var s = nfkc(text).replace(/\s+/g, ' ').trim(); if (!s) return null;
    var m = /^(\d{1,4})(?:[ :：.]+(.*))?$/.exec(s);
    for (var i = 0; i < cls.length; i++) {
      if (m && cls[i].code === m[1] && (!m[2] || nfkc(m[2]).trim() === nfkc(cls[i].name))) return cls[i];
      if (nfkc(cls[i].name) === s) return cls[i];
    }
    return null;
  }
  var CALC_HEADS = ['年度の計', '1〜3月の計', '年計', '売上計画', '粗利計画'];   // ひな型の式の列（読まない・年計は 0.2.0 までの名前）
  var FIRST_ROW = 5, HEAD_ROW = 4, FIRST_MONTH_COL = 12;               // L〜Z が 15か月
  var STEP_SHEET = '段取り';
  var STEP_KEYS = ['id', 'ver', 'dept', 'name', 'guide', 'pf', 'pt', 'ef', 'et', 'owner', 'status', 'memo'];
  var STEP_HEADS = ['行の番号', '版', '部門', '実施項目', '標準の段', '準備開始', '準備終了', '実行開始', '実行終了', '担当', '進み具合', 'メモ'];
  var STEP_FIELDS = { name: '実施項目', pf: '準備開始', pt: '準備終了', ef: '実行開始', et: '実行終了', owner: '担当', status: '進み具合', memo: 'メモ' };
  var STEP_STATUS = ['未着手', '進行中', '済み'];
  var STEP_TEXT_MAX = { name: 40, owner: 20, memo: 200 };
  var STEP_BAND_COL = 13;                                              // M〜AA が 15か月の帯
  var TPL_NAME = /^(\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(app|core)\.xml|xl\/(workbook|styles|sharedStrings)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/theme\/theme[1-9]\.xml|xl\/worksheets\/sheet[1-9]\.xml)$/;
  var TPL_NEED = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml'];
  var TPL_MAX = 4 * 1024 * 1024;
  function templateFiles(parts) {
    function bad() { var e = new Error('ひな型の形が違います。'); e.userMessage = e.message; return e; }
    if (!parts || typeof parts !== 'object' || Array.isArray(parts)) throw bad();
    var names = Object.keys(parts), total = 0, files = [];
    for (var i = 0; i < names.length; i++) {
      var n = names[i], t = parts[n];
      if (!TPL_NAME.test(n) || typeof t !== 'string' || !/^\s*</.test(t)) throw bad();
      total += t.length; if (total > TPL_MAX) throw bad();
      files.push({ name: n, text: t });
    }
    if (TPL_NEED.some(function (x) { return names.indexOf(x) < 0; })) throw bad();
    files.sort(function (a, b) { return (b.name === '[Content_Types].xml') - (a.name === '[Content_Types].xml'); });
    return files;
  }
  function capacityOf(md, first) { var c = 0; md.rows.forEach(function (r) { if (r.r >= first && r.r < first + 3000) c = Math.max(c, r.r - first + 1); }); return c - 2; } // いちばん下の2行は、空けた行とクレジットの行
  /**
   * ひな型に単品（と段取り）を入れて xlsx（Uint8Array）を返す。
   *   rows: [{id,ver,dept,cat,jan,name,maker,spec,price,cost,loss,months(15)}]・opts: { year, title, steps: [段取りの行]（無ければ段取りのシートは空のまま）, stepTitle }
   */
  async function writePlanBook(Book, X, templateBytes, rows, opts) {
    var wb = await Book.openWorkbook(templateBytes);
    var md = wb.model('計画');
    var year = opts.year;
    var capacity = capacityOf(md, FIRST_ROW);
    if (rows.length > capacity) { var e = new Error('ひな型の行（' + capacity + '）より単品が多いです。部門をえらんで分けて落としてください。'); e.userMessage = e.message; throw e; }
    function setter(m) {
      return {
        str: function (ref, t) { m.set(ref, (t === '' || t === null || t === undefined) ? { kind: 'blank' } : { kind: 'str', sstIndex: wb.addString(String(t)) }); },
        num: function (ref, n) { m.set(ref, (n === null || n === undefined || n === '') ? { kind: 'blank' } : { kind: 'num', value: Number(n) }); }
      };
    }
    var w = setter(md);
    w.num('B1', year);
    w.str('C1', opts.title || '');
    w.str('A3', 'ids:' + rows.map(function (r) { return r.id + ':' + r.ver; }).join(','));
    w.str('L3', year + '年1〜3月（1〜3月の計）');
    w.str('O3', '年度（' + year + '年4月〜' + (year + 1) + '年3月）＝年度の計・売上はここだけ');
    rows.forEach(function (row, i) {
      var r = FIRST_ROW + i;
      w.str('A' + r, row.id); w.num('B' + r, row.ver); w.str('C' + r, row.dept); w.str('D' + r, row.cat); w.str('E' + r, row.jan);
      w.str('F' + r, row.name); w.str('G' + r, row.maker); w.str('H' + r, row.spec); w.num('I' + r, row.price); w.num('J' + r, row.cost); w.num('K' + r, row.loss);
      w.str(AREA_COL + r, row.area || AREA_ALL);
      for (var m = 0; m < NM; m++) w.num(X.colName(FIRST_MONTH_COL + m) + r, row.months[m] || 0);   // 15か月とも同じ（0 も 0）
    });
    wb.compute('計画');
    if (wb.has(STEP_SHEET)) {
      var sm = wb.model(STEP_SHEET), s = setter(sm), steps = opts.steps || [];
      var cap2 = capacityOf(sm, FIRST_ROW);
      if (steps.length > cap2) { var e2 = new Error('ひな型の段取りの行（' + cap2 + '）より多いです。部門をえらんで分けて落としてください。'); e2.userMessage = e2.message; throw e2; }
      s.num('B1', year);
      s.str('C1', opts.stepTitle || ('バイヤーの段取り表 ' + year + '年度（' + year + '年1月〜' + (year + 1) + '年3月）'));
      s.str('A3', 'ids:' + steps.map(function (st) { return st.id + ':' + st.ver; }).join(','));
      PERIOD.forEach(function (p, i) {
        s.num(X.colName(STEP_BAND_COL + i) + '4', serialOf(ymd(year + p.yOff, p.m, 1)));
        if (i === 0 || i === 12) s.str(X.colName(STEP_BAND_COL + i) + '3', (year + p.yOff) + '年');
      });
      steps.forEach(function (st, i) {
        var r = FIRST_ROW + i;
        s.str('A' + r, st.id); s.num('B' + r, st.ver); s.str('C' + r, st.dept); s.str('D' + r, st.name); s.str('E' + r, st.guide);
        ['pf', 'pt', 'ef', 'et'].forEach(function (k, j) { s.num(X.colName(6 + j) + r, st[k] ? serialOf(st[k]) : null); });
        s.str('J' + r, st.owner); s.str('K' + r, st.status || '未着手'); s.str('L' + r, st.memo);
      });
    }
    return wb.save();
  }

  /**
   * 1枚だけの表の xlsx の部品（直してほしい店の一覧など）→ writeZip に渡す [{ name, text }]。
   *   title: 1行目・head: 3行目の見出し・rows: 4行目から（字か数）。いちばん下にクレジット。字は inlineStr（式にならない・sharedStrings を作らない）
   */
  function simpleSheetFiles(sheetName, title, head, rows, widths) {
    function esc(s) { return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function col(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
    function cell(r, c, v, st) {
      var ref = col(c) + r, s = st ? ' s="' + st + '"' : '';
      if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + s + '><v>' + v + '</v></c>';
      if (v === null || v === undefined || v === '') return '';
      return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
    }
    var all = [[title], [], head].concat(rows, [[], [CREDIT]]);
    var xml = all.map(function (row, i) { var r = i + 1; return '<row r="' + r + '">' + row.map(function (v, c) { return cell(r, c, v, r === 1 ? 2 : r === 3 ? 1 : 0); }).join('') + '</row>'; }).join('');
    var cols = (widths || head.map(function () { return 14; })).map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('');
    var NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var X0 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return [
      { name: '[Content_Types].xml', text: X0 + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', text: X0 + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + RNS + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', text: X0 + '<workbook xmlns="' + NS + '" xmlns:r="' + RNS + '"><sheets><sheet name="' + esc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: X0 + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + RNS + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + RNS + '/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', text: X0 + '<styleSheet xmlns="' + NS + '"><fonts count="3"><font><sz val="10"/><name val="Yu Gothic"/></font><font><b/><sz val="10"/><name val="Yu Gothic"/></font><font><b/><sz val="14"/><name val="Yu Gothic"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', text: X0 + '<worksheet xmlns="' + NS + '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + cols + '</cols><sheetData>' + xml + '</sheetData></worksheet>' }
    ];
  }

  /** zip の目次だけを読む（解かない）→ { names, total（解いた後の大きさの合計・目次の申告） } か null（zip でない） */
  function zipScan(u8) {
    function u16(p) { return u8[p] | (u8[p + 1] << 8); }
    function u32(p) { return (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0; }
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) { if (u32(i) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) return null;
    var count = u16(eocd + 10), p = u32(eocd + 16), names = [], total = 0;
    var dec = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (p + 46 > u8.length || u32(p) !== 0x02014b50) return null;
      var usize = u32(p + 24), nlen = u16(p + 28), xlen = u16(p + 30), clen = u16(p + 32);
      names.push(dec.decode(u8.subarray(p + 46, p + 46 + nlen)));
      total += usize;
      p += 46 + nlen + xlen + clen;
    }
    return { names: names, total: total };
  }
  /** 上げた本を開く前の確かめ（名前・大きさ・zip の目次だけを見る）→ 問題の文 か null */
  function checkUpload(name, size, scan) {
    if (!/\.xlsx$/i.test(name)) return /\.xlsm$/i.test(name) ? 'マクロの入った Excel（.xlsm）は受け取りません。画面で落とした .xlsx を使ってください。' : 'Excel（.xlsx）だけを受け取ります（.' + (String(name).split('.').pop() || '') + ' は読みません）。';
    if (size > 4 * 1024 * 1024) return '4MB より大きいファイルは受け取りません。';
    if (size === 0) return '中身が空のファイルです。';
    if (scan === undefined) return null;
    if (!scan) return 'Excel（.xlsx）として読めませんでした。ファイルが壊れているか、別の形式です。';
    if (scan.names.length > 200 || scan.total > 60 * 1024 * 1024) return 'ファイルの中身が大きすぎます（画面で落とした Excel を使ってください）。';
    if (scan.names.some(function (n) { return /vbaProject|\.bin$|activeX|embeddings\/|externalLink/i.test(n); })) return 'マクロ・埋め込み・ほかのブックへのつながりの入った Excel は受け取りません。画面で落とした Excel に書き写してください。';
    return null;
  }
  /** 開いた本から、名前のシートの表を引く（無ければ null） */
  function sheetGrid(X, book, name) {
    if (book.sheetName === name) return X.gridOf(book);
    var s = book.sheets.filter(function (x) { return x.name === name; })[0];
    if (!s || !book.files.has(s.path)) return null;
    return X.gridOf(Object.assign({}, book, { sheet: new X.SheetModel(new TextDecoder('utf-8').decode(book.files.get(s.path))) }));
  }
  /** 計画と段取りの表（計画のシートが無ければ1枚目）→ { plan, steps（無ければ null） } */
  function gridsOf(X, book) { return { plan: sheetGrid(X, book, '計画') || X.gridOf(book), steps: sheetGrid(X, book, STEP_SHEET) }; }
  function headKey(v) { return nfkc(v).replace(/\s/g, '').replace(/[（(][^）)]*[）)]$/, ''); }
  /**
   * 見出しの字 → 15か月の何番目か → { i, old, plain } か null。
   *   「1月・2月・3月」（plain）は、同じ行に「翌1〜3月」があれば年度の前の 1〜3月・無ければ前の形（12か月）の翌1〜3月（readPlanGrid が決める）。
   *   0.1.0・0.2.0 の「準備1月」も 1〜3月として読む。
   */
  function monthOfHead(t) {
    var m;
    if ((m = /^準備(\d{1,2})月$/.exec(t)) && Number(m[1]) >= 1 && Number(m[1]) <= 3) return { i: Number(m[1]) - 1, old: false };
    if ((m = /^翌(\d{1,2})月$/.exec(t)) && Number(m[1]) >= 1 && Number(m[1]) <= 3) return { i: 11 + Number(m[1]), old: false };
    if ((m = /^(\d{1,2})月$/.exec(t))) { var n = Number(m[1]); if (n >= 4 && n <= 12) return { i: n - 1, old: false }; if (n >= 1 && n <= 3) return { i: n - 1, old: false, plain: true }; }
    return null;
  }

  /**
   * 上げた本の計画の表を読む（見出しの名前で列を決める）→ { rows, problems, ignored, year, exported, oldForm }
   *   前の形（4〜翌3月の12か月・1〜3月の列が無い）も読む: 無い月は undefined（＝変えない）
   */
  function readPlanGrid(grid) {
    var headRow = null, col = {}, ignored = [], oldForm = false;
    var headKeys = HEADS.map(headKey);
    for (var r = 1; r <= Math.min(grid.maxRow, 15) && headRow === null; r++) {
      var found = {}, other = [], old = false, plain = [];
      for (var c = 1; c <= grid.maxCol; c++) {
        var v = grid.value(r, c); if (typeof v !== 'string' || !v.trim()) continue;
        var t = headKey(v), hit = false;
        var k = headKeys.indexOf(t);
        if (k >= 0 && found[KEYS[k]] === undefined) { found[KEYS[k]] = c; hit = true; }
        var mh = monthOfHead(t);
        if (mh && mh.plain) { plain.push({ i: mh.i, c: c }); hit = true; }
        else if (mh && found['m' + mh.i] === undefined) { found['m' + mh.i] = c; hit = true; if (mh.old) old = true; }
        if (!hit && CALC_HEADS.indexOf(t) < 0) other.push(String(v).trim().slice(0, 20));
      }
      var withNext = found.m12 !== undefined || found.m13 !== undefined || found.m14 !== undefined;   // 「翌1〜3月」がある＝15か月の形
      plain.forEach(function (x) { var i = withNext ? x.i : 12 + x.i; if (found['m' + i] === undefined) { found['m' + i] = x.c; if (!withNext) old = true; } });
      if (found.name !== undefined && found.jan !== undefined) { headRow = r; col = found; ignored = other; oldForm = old; }
    }
    if (headRow === null) return { rows: [], problems: ['見出しの行（JAN・品名）が見つかりません。画面で落とした Excel を使ってください。'], ignored: [] };
    var missing = PERIOD.filter(function (p) { return !p.prep && col['m' + p.i] === undefined; }).map(function (p) { return p.label; });
    if (missing.length) return { rows: [], problems: ['月の列が足りません（' + missing.join('・') + '）。'], ignored: ignored };
    var yv = grid.value(1, 2);
    var year = typeof yv === 'number' ? yv : null;
    var ex = grid.value(3, 1);
    var exported = null;
    if (typeof ex === 'string' && ex.indexOf('ids:') === 0) {
      exported = Object.create(null);
      ex.slice(4).split(',').forEach(function (p) { var q = p.split(':'); if (/^K[0-9a-z]{6,20}$/.test(q[0])) exported[q[0]] = Number(q[1]) || 0; });
    }
    var rows = [];
    for (var rr = headRow + 1; rr <= grid.maxRow; rr++) {
      var row = { rowNo: rr, months: [], formulas: [] }; var any = false;
      KEYS.forEach(function (key2, ki) {
        var c2 = col[key2]; if (!c2) { row[key2] = null; return; }
        if (grid.formula(rr, c2) !== null) { row.formulas.push(HEADS[ki]); row[key2] = null; any = true; return; }
        var v2 = grid.value(rr, c2); row[key2] = v2;
        if (key2 !== 'ver' && key2 !== 'id' && key2 !== 'area' && v2 !== null && v2 !== '') any = true;   // エリアだけの行は空の行（行の中身を消して、エリアの列が残った）
      });
      for (var mm = 0; mm < NM; mm++) {
        var cm = col['m' + mm];
        if (cm === undefined) { row.months.push(undefined); continue; }  // 前の形: 1〜3月の列が無い＝変えない
        if (grid.formula(rr, cm) !== null) { row.formulas.push(PERIOD[mm].label); row.months.push(null); any = true; continue; }
        var v3 = grid.value(rr, cm); row.months.push(v3); if (v3 !== null && v3 !== '' && v3 !== 0) any = true;
      }
      if (!any) continue;                                   // 空の行（書式だけ）
      var texts = KEYS.map(function (k3) { return row[k3]; }).filter(function (x) { return x !== null && x !== ''; });
      if (texts.length === 1 && texts[0] === CREDIT && !row.formulas.length) continue; // いちばん下のクレジット
      rows.push(row);
    }
    return { rows: rows, problems: [], ignored: ignored, year: year, exported: exported, oldForm: oldForm };
  }

  /**
   * 上げた行を、いまの中身と見比べる。→ [{ kind, rowNo, item, next, fields, reason }]
   *   kind: add（足す）・change（変わる）・same（同じ）・bad（入れない）・conflict（画面で後から直した行）・remove（消える）・removeConflict（画面で後から直した行が消える）
   *   state: { items（いまの中身＝窓口の getPlan）, meta, me }。exported: 落としたときの行の番号と版（無ければ「消える」は出さない）
   */
  function diffImport(rows, state, exported) {
    var me = state.me, deptMeta = Object.create(null);
    state.meta.depts.forEach(function (d) { deptMeta[d.name] = d; });
    var classes = state.meta.classes || {}, areas = state.meta.areas || [];
    var byId = Object.create(null), byJan = Object.create(null);           // byJan の鍵＝エリア|JAN（インストアの品はエリアごとに別の行）
    state.items.forEach(function (it) { byId[it.id] = it; byJan[(it.area || AREA_ALL) + '|' + it.jan] = it; });
    var canWrite = function (dept) { return me.canWrite && me.write.indexOf(dept) >= 0; };
    var seen = Object.create(null); var out = []; var present = Object.create(null);
    rows.forEach(function (row) {
      var id = row.id ? nfkc(row.id).trim() : ''; var jan = row.jan === null || row.jan === undefined ? '' : janOf(row.jan);
      var hasArea = row.area !== null && row.area !== undefined && nfkc(row.area).trim() !== '';
      var area = hasArea ? nfkc(row.area).trim() : (isInstore(jan) ? '' : AREA_ALL);
      var item = (id && byId[id]) || (!id && jan && area && byJan[area + '|' + jan]) || null;
      if (item) present[item.id] = true;
      function bad(reason) { out.push({ kind: 'bad', rowNo: row.rowNo, item: item, reason: reason, name: row.name }); }
      if (row.formulas && row.formulas.length) return bad('式が入っています（' + row.formulas.slice(0, 3).join('・') + '）。数か字で入れてください');
      if (id && !item) return bad('この行は見つかりません（消されたか、ほかの年度の行です）');
      if (item && hasArea && area !== (item.area || AREA_ALL)) return bad('エリアは変えられません（画面で消して、足し直します）');
      var key = item ? item.id : 'J' + area + '|' + jan;
      if (seen[key]) return bad('上の ' + seen[key] + ' 行目と同じ単品です（上の行を使います）');
      seen[key] = row.rowNo;
      var next = { months: [] }, inFile = []; var badMsg = null;
      [['price', '平均売価', 'yen'], ['cost', '納価', 'yen'], ['loss', 'ロス率', 'loss']].forEach(function (f) {
        var r = readNum(row[f[0]], f[2]); if (!r.ok) badMsg = badMsg || (f[1] + ': ' + r.msg);
        next[f[0]] = r.value;
      });
      for (var m = 0; m < NM; m++) {
        if (row.months[m] === undefined) { next.months.push(item ? (item.months[m] || 0) : 0); inFile.push(false); continue; } // 列の無い月は変えない
        var r = readNum(row.months[m], 'qty');
        if (!r.ok) { badMsg = badMsg || (PERIOD[m].label + 'の数量: ' + r.msg); break; }
        next.months.push(r.value); inFile.push(true);
      }
      ['name', 'maker', 'spec', 'cat', 'dept'].forEach(function (k) { next[k] = row[k] === null || row[k] === undefined ? '' : nfkc(row[k]).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); });
      [['name', 60, '品名'], ['maker', 40, 'メーカー'], ['spec', 40, '規格'], ['cat', 30, '分類']].forEach(function (f) { if (next[f[0]].length > f[1]) badMsg = badMsg || (f[2] + 'は ' + f[1] + ' 字までです'); });
      if (badMsg) return bad(badMsg);
      // 分類: 一覧のある部門（候補を取り込んだ部門）は、一覧の名前にそろえる（空は変えない）
      var cls = classes[item ? item.dept : next.dept] || [];
      if (cls.length && next.cat) {
        var hit = classOfText(cls, next.cat);
        if (!hit) return bad('分類「' + next.cat + '」は一覧にありません（' + cls.map(function (c) { return c.code + ' ' + c.name; }).join('・') + '）');
        next.cat = hit.name;
      }
      if (!item) { // 新しい単品
        if (!jan) return bad('JAN がありません');
        if (!janOk(jan)) return bad('JAN の桁か確かめの数字が合いません');
        if (!next.name) return bad('品名がありません');
        if (!deptMeta[next.dept]) return bad('部門の名前が違います（' + state.meta.depts.map(function (d) { return d.name; }).join('・') + '）');
        if (!canWrite(next.dept)) return bad('見るだけの人は入れられません');
        if (isInstore(jan) && (!area || area === AREA_ALL)) return bad('インストアの品（02 で始まる番号）は、エリアを入れます' + (areas.length ? '（' + areas.join('・') + '）' : ''));
        if (!isInstore(jan) && area !== AREA_ALL) return bad('JAN の品のエリアは「' + AREA_ALL + '」です（全社で1行）');
        if (area !== AREA_ALL && areas.indexOf(area) < 0) return bad('エリアの名前が違います' + (areas.length ? '（' + areas.join('・') + '）' : '（候補を取り込んだ後に足せます）'));
        next.jan = jan; next.area = area;
        if (next.loss === null && deptMeta[next.dept].lossOnAdd !== null) next.loss = deptMeta[next.dept].lossOnAdd;
        return out.push({ kind: 'add', rowNo: row.rowNo, item: null, next: next, fields: [] });
      }
      if (next.dept && next.dept !== item.dept) return bad('部門は変えられません（画面で消して、足し直します）');
      if (!next.name) return bad('品名を空にはできません');
      var fields = [];
      if (cls.length && !next.cat) next.cat = String(item.cat || '');
      ['name', 'maker', 'spec', 'cat'].forEach(function (k) { if (next[k] !== String(item[k] || '')) fields.push(k); });
      ['price', 'cost', 'loss'].forEach(function (k) { var a = item[k] === undefined ? null : item[k]; if (!(a === next[k] || (a !== null && next[k] !== null && Number(a) === Number(next[k])))) fields.push(k); });
      for (var mm = 0; mm < NM; mm++) { if (inFile[mm] && (item.months[mm] || 0) !== next.months[mm]) fields.push('m' + mm); }
      if (fields.length && !canWrite(item.dept)) return bad('見るだけの人は入れられません');      // 変えていなければ「同じ」
      var fileVer = readNum(row.ver, 'yen').value;
      var kind = fields.length ? 'change' : 'same';
      if (fields.length && fileVer !== null && fileVer < item.ver) kind = 'conflict';
      out.push({ kind: kind, rowNo: row.rowNo, item: item, next: next, fields: fields, fileVer: fileVer });
    });
    // 消える: 落としたときにあって、上げた本に無い行（落とした後に足した行は消さない）
    if (exported) {
      Object.keys(exported).forEach(function (id) {
        var it = byId[id];
        if (!it || present[id] || !canWrite(it.dept)) return;
        out.push({ kind: it.ver > exported[id] ? 'removeConflict' : 'remove', rowNo: '', item: it, next: null, fields: [], fileVer: exported[id] });
      });
    }
    return out;
  }

  // ---- Excel（段取り） ----
  /** 上げた本の段取りの表を読む → { rows, problems, exported }。表が無い（前のひな型）なら rows は空 */
  function readStepGrid(grid) {
    if (!grid) return { rows: [], problems: [], exported: null, none: true };
    var headRow = null, col = {};
    var keys = STEP_HEADS.map(headKey);
    for (var r = 1; r <= Math.min(grid.maxRow, 15) && headRow === null; r++) {
      var found = {};
      for (var c = 1; c <= grid.maxCol; c++) {
        var v = grid.value(r, c); if (typeof v !== 'string' || !v.trim()) continue;
        var k = keys.indexOf(headKey(v));
        if (k >= 0 && found[STEP_KEYS[k]] === undefined) found[STEP_KEYS[k]] = c;
      }
      if (found.name !== undefined && found.pf !== undefined) { headRow = r; col = found; }
    }
    if (headRow === null) return { rows: [], problems: ['段取りの表の見出し（実施項目・準備開始）が見つかりません。'], exported: null };
    var ex = grid.value(3, 1), exported = null;
    if (typeof ex === 'string' && ex.indexOf('ids:') === 0) {
      exported = Object.create(null);
      ex.slice(4).split(',').forEach(function (p) { var q = p.split(':'); if (/^T[0-9a-z]{6,20}$/.test(q[0])) exported[q[0]] = Number(q[1]) || 0; });
    }
    var rows = [];
    for (var rr = headRow + 1; rr <= grid.maxRow; rr++) {
      var row = { rowNo: rr, formulas: [] }, any = false;
      STEP_KEYS.forEach(function (k, ki) {
        var c2 = col[k]; if (!c2) { row[k] = undefined; return; }
        if (grid.formula(rr, c2) !== null) { row.formulas.push(STEP_HEADS[ki]); row[k] = null; any = true; return; }
        var v2 = grid.value(rr, c2); row[k] = v2;
        if (k !== 'ver' && k !== 'id' && k !== 'guide' && k !== 'status' && k !== 'dept' && v2 !== null && v2 !== '') any = true;
      });
      if (!any && !(row.id && String(row.id).trim())) continue;      // 空の行
      if (row.name === CREDIT || (!any && row.dept === CREDIT)) continue;
      rows.push(row);
    }
    return { rows: rows, problems: [], exported: exported };
  }
  function cleanStepText(v, k) {
    var s = v === null || v === undefined ? '' : nfkc(typeof v === 'number' ? String(v) : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > STEP_TEXT_MAX[k] ? null : s;
  }
  /**
   * 上げた段取りを、いまの段取りと見比べる（計画と同じ形）→ [{ kind, rowNo, item, next, fields, reason }]
   *   state: { steps（窓口の getPlan の steps）, me, year }。標準の行は消えない・名前は変えない
   */
  function diffSteps(rows, state, exported) {
    var me = state.me, year = state.year;
    var byId = Object.create(null); state.steps.forEach(function (st) { byId[st.id] = st; });
    var canWrite = function (dept) { return me.canWrite && me.write.indexOf(dept) >= 0; };
    var seen = Object.create(null), present = Object.create(null), out = [];
    rows.forEach(function (row) {
      var id = row.id ? nfkc(row.id).trim() : '';
      var item = id ? byId[id] || null : null;
      if (item) present[item.id] = true;
      var name0 = row.name === null || row.name === undefined ? '' : String(row.name);
      function bad(reason) { out.push({ kind: 'bad', rowNo: row.rowNo, item: item, reason: reason, name: item ? item.name : name0 }); }
      if (row.formulas.length) return bad('式が入っています（' + row.formulas.slice(0, 3).join('・') + '）。日付か字で入れてください');
      if (id && !item) return bad('この段取りの行は見つかりません（消されたか、ほかの年度の行です）');
      if (item && seen[item.id]) return bad('上の ' + seen[item.id] + ' 行目と同じ段取りです（上の行を使います）');
      if (item) seen[item.id] = row.rowNo;
      var next = {}, badMsg = null;
      ['pf', 'pt', 'ef', 'et'].forEach(function (k) {
        if (row[k] === undefined) { next[k] = item ? item[k] : ''; return; }
        var d = readDate(row[k], year); if (!d.ok) badMsg = badMsg || (STEP_FIELDS[k] + ': ' + d.msg); else next[k] = d.value;
      });
      ['name', 'owner', 'memo'].forEach(function (k) {
        if (row[k] === undefined) { next[k] = item ? item[k] : ''; return; }
        var s = cleanStepText(row[k], k); if (s === null) badMsg = badMsg || (STEP_FIELDS[k] + 'は ' + STEP_TEXT_MAX[k] + ' 字までです'); else next[k] = s;
      });
      var stv = row.status === undefined ? (item ? item.status : '未着手') : (cleanStepText(row.status, 'owner') || '未着手');
      if (STEP_STATUS.indexOf(stv) < 0) badMsg = badMsg || ('進み具合は ' + STEP_STATUS.join('・') + ' のどれかです');
      next.status = stv;
      if (badMsg) return bad(badMsg);
      if (next.pf && next.pt && next.pf > next.pt) return bad('準備の終了が開始より前です');
      if (next.ef && next.et && next.ef > next.et) return bad('実行の終了が開始より前です');
      if (!item) {
        if (!next.name) return bad('実施項目がありません');
        var dept = row.dept === null || row.dept === undefined ? '' : nfkc(row.dept).trim();
        if (!dept && me.write.length === 1) dept = me.write[0];
        if (!canWrite(dept)) return bad(!dept ? '部門を入れてください' : me.canWrite ? '部門の名前が違います（' + me.write.join('・') + '）' : '見るだけの人は入れられません');
        next.dept = dept;
        return out.push({ kind: 'add', rowNo: row.rowNo, item: null, next: next, fields: [] });
      }
      if (row.dept !== undefined && row.dept !== null && String(row.dept).trim() && nfkc(row.dept).trim() !== item.dept) return bad('部門は変えられません');
      if (item.std && next.name !== nfkc(item.name).replace(/\s+/g, ' ').trim()) return bad('標準の実施項目の名前は変えられません（' + item.name + '）');
      if (item.std) next.name = item.name;                         // 標準の名前は窓口の字のまま（読むときに全角のかっこを半角にしたので戻す）
      if (!next.name) return bad('実施項目を空にはできません');
      var fields = [];
      Object.keys(STEP_FIELDS).forEach(function (k) { if (String(next[k] || '') !== String(item[k] || '')) fields.push(k); });
      if (fields.length && !canWrite(item.dept)) return bad('見るだけの人は入れられません');
      var fileVer = readNum(row.ver, 'yen').value;
      var kind = fields.length ? 'change' : 'same';
      if (fields.length && fileVer !== null && fileVer < item.ver) kind = 'conflict';
      out.push({ kind: kind, rowNo: row.rowNo, item: item, next: next, fields: fields, fileVer: fileVer });
    });
    if (exported) {
      Object.keys(exported).forEach(function (id) {
        var it = byId[id];
        if (!it || it.std || present[id] || !canWrite(it.dept)) return;   // 標準の行は消えない
        out.push({ kind: it.ver > exported[id] ? 'removeConflict' : 'remove', rowNo: '', item: it, next: null, fields: [], fileVer: exported[id] });
      });
    }
    return out;
  }

  /**
   * 見比べと選んだ物 → 窓口へ送る形（base＝見比べたときの版）。take[i]: 画面で後から直した行を Excel にする・消える行を消す か
   *   月は、変わった月だけ値・ほかは null（窓口は null の月を変えない）。段取りは steps に同じ形で
   */
  function importBody(diff, take, year, opId, stepDiff, stepTake) {
    var adds = [], changes = [], removes = [];
    take = take || {};
    diff.forEach(function (d, i) {
      if (d.kind === 'add') adds.push({ dept: d.next.dept, area: d.next.area || AREA_ALL, jan: d.next.jan, name: d.next.name, cat: d.next.cat, maker: d.next.maker, spec: d.next.spec, price: d.next.price, cost: d.next.cost, loss: d.next.loss, months: d.next.months });
      else if (d.kind === 'change' || (d.kind === 'conflict' && take[i])) {
        var c = { id: d.item.id, base: d.item.ver };
        d.fields.forEach(function (f) {
          if (/^m\d+$/.test(f)) { if (!c.months) c.months = PERIOD.map(function () { return null; }); c.months[Number(f.slice(1))] = d.next.months[Number(f.slice(1))]; }
          else c[f] = d.next[f];
        });
        changes.push(c);
      } else if ((d.kind === 'remove' && take[i] !== false) || (d.kind === 'removeConflict' && take[i])) removes.push({ id: d.item.id, base: d.item.ver });
    });
    var body = { year: year, opId: opId, adds: adds, changes: changes, removes: removes };
    if (stepDiff && stepDiff.length) {
      var sa = [], sc = [], sr = [];
      stepTake = stepTake || {};
      stepDiff.forEach(function (d, i) {
        if (d.kind === 'add') { var a = { dept: d.next.dept }; Object.keys(STEP_FIELDS).forEach(function (k) { a[k] = d.next[k]; }); sa.push(a); }
        else if (d.kind === 'change' || (d.kind === 'conflict' && stepTake[i])) { var c = { id: d.item.id, base: d.item.ver }; d.fields.forEach(function (f) { c[f] = d.next[f]; }); sc.push(c); }
        else if ((d.kind === 'remove' && stepTake[i] !== false) || (d.kind === 'removeConflict' && stepTake[i])) sr.push({ id: d.item.id, base: d.item.ver });
      });
      if (sa.length + sc.length + sr.length) body.steps = { adds: sa, changes: sc, removes: sr };
    }
    return body;
  }

  var api = {
    PERIOD: PERIOD, NM: NM, OPS_FROM: OPS_FROM, CREDIT: CREDIT, DEPT_COLORS: DEPT_COLORS, COST_DEPTS: COST_DEPTS, HEADS: HEADS, KEYS: KEYS, FIRST_ROW: FIRST_ROW, HEAD_ROW: HEAD_ROW, FIRST_MONTH_COL: FIRST_MONTH_COL,
    STEP_SHEET: STEP_SHEET, STEP_HEADS: STEP_HEADS, STEP_FIELDS: STEP_FIELDS, STEP_STATUS: STEP_STATUS, STEP_TEXT_MAX: STEP_TEXT_MAX, STEP_BAND_COL: STEP_BAND_COL,
    AREA_ALL: AREA_ALL, isInstore: isInstore, classOfText: classOfText, simpleSheetFiles: simpleSheetFiles,
    sum: sum, fmt: fmt, kyen: kyen, nfkc: nfkc, readNum: readNum, janOf: janOf, janOk: janOk, calc: calc, lossMissing: lossMissing, splitByArea: splitByArea,
    readDate: readDate, dateLabel: dateLabel, serialOf: serialOf, phaseOf: phaseOf, stepMonths: stepMonths, stepsThisMonth: stepsThisMonth,
    addDays: addDays, bandRange: bandRange, xOfDate: xOfDate, dateOfX: dateOfX, stepBars: stepBars, bandGap: bandGap, dragBars: dragBars, barDates: barDates, barText: barText,
    templateFiles: templateFiles, writePlanBook: writePlanBook, zipScan: zipScan, checkUpload: checkUpload, gridsOf: gridsOf, sheetGrid: sheetGrid, headKey: headKey, monthOfHead: monthOfHead,
    readPlanGrid: readPlanGrid, diffImport: diffImport, readStepGrid: readStepGrid, diffSteps: diffSteps, importBody: importBody
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PlanCore = api;
})(typeof self !== 'undefined' ? self : this);
