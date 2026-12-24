// 店ごとの Excel（0.3.0・PO 12/23）: 1部門ずつ、1行＝品×店・列＝15か月。いまの数（自動の割り振り＋手で直した数）が入った形で出し、変わった升だけを入れる。
//   軽くする工夫: いつもの計画の Excel とは別のファイル（押したときに作る）。落としたときの数は、店ごとには持たず、品ごとに1行（全店の数・割合・手直し）を「控え」の隠しシートに置き、上げたときに計算で戻す。
//   空の升は 0（計画の Excel と同じ）。式の升・足した行・見るだけの人は入れない（理由を出す）。
(function (root) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports;
  var P = node ? require('./plan_core.js') : root.PlanCore, A = node ? require('./alloc_core.js') : root.AllocCore;
  var SHEET = '店への割り振り', CTL = '控え', KIND = 'keikaku-stores', HEAD_ROW = 3;
  var HEADS = ['行の番号', '品名', '番号', 'エリア', '店番号', '店名'], KEYS = ['id', 'name', 'jan', 'area', 'store', 'sname'];
  var M0 = HEADS.length;                                       // 1月の列（0 から数えて）

  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function orderOf(stores) { var o = {}; stores.forEach(function (x) { o[x.no] = x.order; }); return o; }
  function areaMap(stores) { var o = {}; stores.forEach(function (x) { o[x.no] = x.area; }); return o; }
  /** その品の行に出す店（店の並びの順）: 割合か手直しのある店＋そのエリアの営業中の店 */
  function storesFor(item, row, stores) {
    var mine = {}; A.storesOf(row, {}).forEach(function (s) { mine[s] = 1; });
    var one = item.area && item.area !== P.AREA_ALL ? item.area : '';
    return stores.filter(function (x) { return mine[x.no] || (!x.closed && (!one || x.area === one)); });
  }
  /** 計算に渡す行（全店の数は計画の行・割合と手直しは getStores） */
  function full(item, row) { return { months: item.months, w: row.w, wf: row.wf, fx: row.fx || {} }; }
  /** 15か月の店の数 → [{ 店番号: 数 }] */
  function quantities(f, order) { var st = A.storesOf(f, order), q = []; for (var m = 0; m < P.NM; m++) q.push(A.monthOf(f, m, order, st).q); return q; }

  // ---------------- 落とす ----------------
  function esc(s) { return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function str(ref, v, st) { return v === '' || v === null || v === undefined ? '' : '<c r="' + ref + '"' + (st ? ' s="' + st + '"' : '') + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>'; }
  /**
   * o: { year, label, dept, items（出す品・計画の行の形）, rows: { id: { ver, w, wf, fx } }, stores } → { files（writeZip に渡す）, lines, items }
   *   字は全部 inlineStr（式にならない）。手で直した升は黄色。
   */
  function bookFiles(o) {
    var C = []; for (var c = 0; c <= M0 + P.NM; c++) C.push(colName(c));
    var order = orderOf(o.stores), out = [], ctl = [], r = HEAD_ROW, n = 0;
    out.push('<row r="1" ht="22" customHeight="1">' + str('B1', '店への割り振り（' + o.dept + '・' + o.label + '）', 2) + '</row>');
    out.push('<row r="2">' + str('B2', '直すのは月の数だけです。直したら、画面の「店ごとの Excel を上げる」で入れます。黄色＝手で直した店の数', 5) + '</row>');
    out.push('<row r="3">' + HEADS.concat(P.PERIOD.map(function (p) { return p.label; }), ['年度の計']).map(function (h, i) { return str(C[i] + 3, h, 1); }).join('') + '</row>');
    ctl.push('<row r="1">' + str('A1', KIND) + '<c r="B1"><v>' + Number(o.year) + '</v></c>' + str('C1', o.dept) + '</row>');
    o.items.forEach(function (it) {
      var row = o.rows[it.id]; if (!row) return;
      var f = full(it, row), q = quantities(f, order); n++;
      ctl.push('<row r="' + (n + 1) + '">' + str('A' + (n + 1), it.id) + '<c r="B' + (n + 1) + '"><v>' + Number(row.ver) + '</v></c>' + str('C' + (n + 1), JSON.stringify({ m: it.months, w: row.w, f: row.wf, x: f.fx })) + '</row>');
      storesFor(it, row, o.stores).forEach(function (s) {
        r++; var fy = 0, cells = '';
        for (var k = 0; k < P.NM; k++) {
          var v = q[k][s.no] || 0;
          if (k >= P.OPS_FROM) fy += v;
          cells += '<c r="' + C[M0 + k] + r + '" s="' + (has(f.fx[k], s.no) ? 4 : 3) + '"><v>' + v + '</v></c>';
        }
        out.push('<row r="' + r + '">' + str('A' + r, it.id) + str('B' + r, it.name) + str('C' + r, it.jan) + str('D' + r, s.area) + '<c r="E' + r + '"><v>' + s.no + '</v></c>' + str('F' + r, s.name) + cells +
          '<c r="' + C[M0 + P.NM] + r + '" s="6"><f>SUM(' + C[M0 + P.OPS_FROM] + r + ':' + C[M0 + P.NM - 1] + r + ')</f><v>' + fy + '</v></c></row>');
      });
    });
    var last = Math.max(r, HEAD_ROW);
    out.push('<row r="' + (last + 2) + '">' + str('B' + (last + 2), P.CREDIT, 5) + '</row>');
    var W = [0, 30, 16, 9, 7, 12];
    var cols = W.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (w || 14) + '"' + (w ? '' : ' hidden="1"') + ' customWidth="1"/>'; }).join('') +
      '<col min="' + (M0 + 1) + '" max="' + (M0 + P.NM) + '" width="8.5" customWidth="1"/><col min="' + (M0 + P.NM + 1) + '" max="' + (M0 + P.NM + 1) + '" width="10" customWidth="1"/>';
    var NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PNS = 'http://schemas.openxmlformats.org/package/2006/relationships', X0 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    var side = function (t) { return '<' + t + ' style="thin"><color rgb="FFD5DCE4"/></' + t + '>'; };
    var borders = '<border><left/><right/><top/><bottom/><diagonal/></border><border>' + ['left', 'right', 'top', 'bottom'].map(side).join('') + '<diagonal/></border>';
    var xf = function (num, font, fill, border, mid) { return '<xf numFmtId="' + num + '" fontId="' + font + '" fillId="' + fill + '" borderId="' + border + '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"' + (mid ? ' applyAlignment="1"><alignment horizontal="center"/></xf>' : '/>'); };
    var fill = function (rgb) { return '<fill><patternFill patternType="solid"><fgColor rgb="' + rgb + '"/></patternFill></fill>'; };
    var font = function (sz, over) { return '<font>' + (over === 'b' ? '<b/>' : '') + '<sz val="' + sz + '"/>' + (over === 'g' ? '<color rgb="FF475569"/>' : '') + '<name val="Yu Gothic"/></font>'; };
    var ref = 'A' + HEAD_ROW + ':' + C[M0 + P.NM] + last;
    var files = [
      { name: '[Content_Types].xml', text: X0 + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        [['workbook', 'sheet.main'], ['worksheets/sheet1', 'worksheet'], ['worksheets/sheet2', 'worksheet'], ['styles', 'styles']].map(function (x) { return '<Override PartName="/xl/' + x[0] + '.xml" ContentType="' + CT + x[1] + '+xml"/>'; }).join('') + '</Types>' },
      { name: '_rels/.rels', text: X0 + '<Relationships xmlns="' + PNS + '"><Relationship Id="rId1" Type="' + RNS + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', text: X0 + '<workbook xmlns="' + NS + '" xmlns:r="' + RNS + '"><sheets><sheet name="' + SHEET + '" sheetId="1" r:id="rId1"/><sheet name="' + CTL + '" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: X0 + '<Relationships xmlns="' + PNS + '"><Relationship Id="rId1" Type="' + RNS + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + RNS + '/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="' + RNS + '/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', text: X0 + '<styleSheet xmlns="' + NS + '"><fonts count="4">' + font(10) + font(10, 'b') + font(14, 'b') + font(10, 'g') + '</fonts>' +
        '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + fill('FFE8F1FB') + fill('FFFFF3C4') + '</fills>' +
        '<borders count="2">' + borders + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="7">' + xf(0, 0, 0, 0) + xf(0, 1, 2, 1, true) + xf(0, 2, 0, 0) + xf(3, 0, 0, 1) + xf(3, 1, 3, 1) + xf(0, 3, 0, 0) + xf(3, 1, 2, 1) + '</cellXfs></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', text: X0 + '<worksheet xmlns="' + NS + '"><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane xSplit="' + M0 + '" ySplit="' + HEAD_ROW + '" topLeftCell="' + C[M0] + (HEAD_ROW + 1) + '" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>' + cols + '</cols><sheetData>' + out.join('') + '</sheetData><autoFilter ref="' + ref + '"/></worksheet>' },
      { name: 'xl/worksheets/sheet2.xml', text: X0 + '<worksheet xmlns="' + NS + '"><sheetData>' + ctl.join('') + '</sheetData></worksheet>' }
    ];
    return { files: files, lines: r - HEAD_ROW, items: n };
  }

  // ---------------- 読む ----------------
  /** 開いた本 → { rows, problems, ctl: { year, dept, items: { id: { ver, months, w, wf, fx } } } か null } */
  function readBook(X, book) {
    var grid = P.sheetGrid(X, book, SHEET), cg = P.sheetGrid(X, book, CTL);
    if (!grid) return { rows: [], problems: ['店ごとの Excel ではありません。「店ごとの Excel を落とす」で落とした物を使ってください（計画の Excel は「2. 計画を書く」で上げます）。'], ctl: null };
    var headRow = null, col = {}, months = [], c, r;
    for (r = 1; r <= Math.min(grid.maxRow, 12) && headRow === null; r++) {
      col = {}; months = [];
      for (c = 1; c <= grid.maxCol; c++) {
        var v = grid.value(r, c); if (typeof v !== 'string' || !v.trim()) continue;
        var t = P.headKey(v), k = HEADS.indexOf(t), mh = P.monthOfHead(t);
        if (k >= 0 && col[KEYS[k]] === undefined) col[KEYS[k]] = c; else if (mh && months[mh.i] === undefined) months[mh.i] = c;
      }
      if (col.id !== undefined && col.store !== undefined && months.length) headRow = r;
    }
    if (headRow === null) return { rows: [], problems: ['見出しの行（行の番号・店番号・月）が見つかりません。画面で落とした Excel を使ってください。'], ctl: null };
    var ctl = null;
    if (cg && cg.value(1, 1) === KIND) {
      ctl = { year: Number(cg.value(1, 2)) || null, dept: String(cg.value(1, 3) || ''), items: Object.create(null) };
      for (r = 2; r <= cg.maxRow; r++) {
        var id = cg.value(r, 1), x = null;
        if (typeof id !== 'string' || !/^K[0-9a-z]{6,20}$/.test(id)) continue;
        try { x = JSON.parse(String(cg.value(r, 3))); } catch (e) { continue; }
        if (x && Array.isArray(x.m) && x.m.length === P.NM && x.w && typeof x.w === 'object') ctl.items[id] = { ver: Number(cg.value(r, 2)) || 0, months: x.m, w: x.w, wf: x.f, fx: x.x && typeof x.x === 'object' ? x.x : {} };
      }
    }
    var rows = [];
    for (r = headRow + 1; r <= grid.maxRow; r++) {
      var row = { rowNo: r, months: [], formulas: [] }, any = false;
      KEYS.forEach(function (k2) { var v2 = col[k2] ? grid.value(r, col[k2]) : null; row[k2] = v2 === undefined ? null : v2; });
      for (var m = 0; m < P.NM; m++) {
        if (months[m] === undefined) { row.months.push(undefined); continue; }          // 列の無い月は変えない
        if (grid.formula(r, months[m]) !== null) { row.formulas.push(P.PERIOD[m].label); row.months.push(null); any = true; continue; }
        var v3 = grid.value(r, months[m]); row.months.push(v3); if (v3 !== null && v3 !== '') any = true;
      }
      if (!row.id && !row.store && !any) continue;                                       // 空の行・いちばん下のクレジット
      rows.push(row);
    }
    return { rows: rows, problems: [], ctl: ctl };
  }

  // ---------------- 見比べる ----------------
  /**
   * → { list: [{ kind, item, name, cells: [[店, 月, いまの数, Excel の数]], shops, from, to, stale, what, reason, rowNo }], same: 変わらない品の数 }（1品1行のまとめ。入れない行は1行ずつ）
   *   kind: change・conflict（落とした後に画面で直した升がある＝どちらにするか選ぶ）・bad（入れない）
   *   st: { dept, items: { id: 計画の行 }, rows: { id: 割合と手直し }, stores, write: 書ける部門か }
   */
  function diff(rows, ctl, st) {
    var order = orderOf(st.stores), area = areaMap(st.stores), out = [], by = Object.create(null), ids = [], seen = Object.create(null), sname = {};
    st.stores.forEach(function (x) { sname[x.no] = x.name; });
    function bad(row, reason) { out.push({ kind: 'bad', rowNo: row.rowNo, name: String(row.name || '') + (row.sname ? '・' + row.sname : ''), reason: reason, cells: [] }); }
    rows.forEach(function (row) {
      var id = row.id ? String(row.id).trim() : '', it = id ? st.items[id] : null, sr = id ? st.rows[id] : null, s = Number(row.store);
      if (!id) return bad(row, '行の番号がありません（足した行は入りません。品は「2. 計画を書く」で足します）');
      if (!it) return bad(row, 'この行は見つかりません（消されたか、ほかの年度の行です）');
      if (it.dept !== st.dept) return bad(row, 'いま開いている部門（' + st.dept + '）の行ではありません');
      if (!st.write) return bad(row, '見るだけの人は入れられません');
      if (row.formulas.length) return bad(row, '式が入っています（' + row.formulas.slice(0, 3).join('・') + '）。数で入れてください');
      if (!sr) return bad(row, '店の割合がまだ入っていません（次の候補の取り込みで入ります）');
      if (!(s > 0) || !((area[s] && (!it.area || it.area === P.AREA_ALL || area[s] === it.area)) || has(sr.w, String(s)))) return bad(row, 'この品の店ではありません（店番号 ' + (row.store === null ? '空' : row.store) + '）');
      if (seen[id + '|' + s]) return bad(row, '上の ' + seen[id + '|' + s] + ' 行目と同じ品・同じ店です（上の行を使います）');
      seen[id + '|' + s] = row.rowNo;
      var g = by[id];
      if (!g) {
        var q1 = quantities(full(it, sr), order), b = ctl && ctl.items[id];
        g = by[id] = { item: it, q0: b ? quantities(b, order) : q1, q1: q1, cells: [], stale: 0, err: null }; ids.push(id);
      }
      for (var k = 0; k < P.NM; k++) {
        if (row.months[k] === undefined) continue;
        var n = P.readNum(row.months[k], 'qty');
        if (!n.ok) { g.err = g.err || { row: row, msg: P.PERIOD[k].label + 'の数: ' + n.msg }; continue; }
        var was = g.q0[k][s] || 0, now = g.q1[k][s] || 0;
        if (n.value === was || n.value === now) continue;                                // 直していない升・もうその数の升
        g.cells.push([s, k, now, n.value]);
        if (was !== now) g.stale++;
      }
    });
    var same = 0;
    ids.forEach(function (id) {
      var g = by[id], it = g.item, shops = {}, cur = full(it, st.rows[id]), msg = '';
      if (g.err) { bad(g.err.row, g.err.msg + '（この品は、どの升も入れません）'); return; }
      if (!g.cells.length) { same++; return; }
      g.cells.forEach(function (c) { shops[c[0]] = 1; if (msg) return; var r = A.setStore(cur, c[1], c[0], c[3], c[2], order); if (r.ok) cur = r.row; else msg = r.code === A.BIG ? '数が大きすぎます（999万9999 まで）' : '合わない月があります'; });
      if (msg) { out.push({ kind: 'bad', rowNo: '', name: it.name, reason: msg, cells: [] }); return; }
      out.push({ kind: g.stale ? 'conflict' : 'change', rowNo: '', item: it, name: it.name, cells: g.cells, stale: g.stale, shops: Object.keys(shops).length, from: P.sum(it.months), to: P.sum(cur.months),
        what: g.cells.slice(0, 4).map(function (c) { return { store: sname[c[0]] || '店 ' + c[0], month: P.PERIOD[c[1]].label, from: c[2], to: c[3] }; }) });
    });
    var rank = { conflict: 0, bad: 1, change: 2 };
    out.sort(function (a, b) { return rank[a.kind] - rank[b.kind]; });
    return { list: out, same: same };
  }
  /** 入れる品か（食い違いは「Excel にする」を選んだときだけ） */
  function taken(d, i, take) { return d.kind === 'change' || (d.kind === 'conflict' && !!take[i]); }
  /** 窓口へ送る形。1回の升の上限（max）で品ごとに分ける → [[{ id, base, cells }]…]（1つの品は分けない） */
  function bodies(list, take, max) {
    var out = [], cur = [], n = 0;
    list.forEach(function (d, i) {
      if (!taken(d, i, take)) return;
      if (n && n + d.cells.length > max) { out.push(cur); cur = []; n = 0; }
      cur.push({ id: d.item.id, base: d.item.ver, cells: d.cells }); n += d.cells.length;
    });
    if (cur.length) out.push(cur);
    return out;
  }

  var api = { SHEET: SHEET, CTL: CTL, HEADS: HEADS, M0: M0, orderOf: orderOf, areaMap: areaMap, storesFor: storesFor, full: full, quantities: quantities, bookFiles: bookFiles, readBook: readBook, diff: diff, taken: taken, bodies: bodies };
  if (node) module.exports = api; else root.AllocBook = api;
})(typeof self !== 'undefined' ? self : this);
