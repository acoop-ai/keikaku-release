// 見出し・入れる欄の「ここに何を書くか」（ホバーと、キーで欄に入ったとき）。KeikakuHelp.init({ extra })
//   吹き出しは画面に1つだけ（pointer-events:none・押しの邪魔をしない）。打っている間は何もしない（打つ速さに触れない）。
//   中身: 何か・例・だれが入れるか（自動か手か・どこから）。字は textContent で入れる。
(function (root) {
  'use strict';
  // 鍵 → [何か, 例, 入れ方]
  var HELP = {
    name: ['単品の名前。店のレシートに出る名前に近く', '例: 豚ロース厚切り', '手で書く（候補から足すと POS の名前が入る）'],
    jan: ['JAN の品は JAN（8けたか13けた）。インストアの品は店で登録する番号（02 で始まる）', '例: 4901234567894・0240846000000', '手で書く（候補から足すと入る）'],
    area: ['JAN の品は「全社」で1行。インストアの品も、名前とコードが同じなら全社で1行（エリアの数を足す）。名前かコードが違う品はエリアごとに1行。エリアのチップでは、全社の1行はそのエリアの分で出る', '例: 全社・エリアA', '自動（候補から足すと入る）。手で足すインストアの品はエリアを選ぶ'],
    price: ['1個あたりの平均の売り値（税抜）', '例: 198', '手で書く（候補から足すと、前年の POS の平均売価が入る）'],
    cost: ['1個あたりの納価（仕入れ値）。惣菜は原価が自動で入る', '例: 120', '惣菜は自動（番号表・デリカプランナー・POS）。ほかは手で書く。手で直すと「手」'],
    loss: ['廃棄・値引きで失う割合。生鮮（農産・畜産・水産・惣菜・ベーカリー）は空だと橙', '例: 3.5', '手で書く（グロッサリーは 0 から）'],
    m: ['その月に全店で売る数量の計画。1〜3月もほかの月と同じ', '例: 1,200', '手で書く（候補から「前年の数量を月に入れる」で足すと、前年の同じ月が入る）'],
    prep: ['その月に全店で売る数量の計画。1〜3月の計に入る（年度の計には入らない）', '例: 900', '手で書く（候補から「前年の数量を月に入れる」で足すと、前年の同じ月が入る）'],
    qty: ['年度の計（4月〜翌3月の数量の合計）。1〜3月は入らない', '', '自動（月の数量から）'],
    jm: ['1〜3月の計（1月〜3月の数量の合計）', '', '自動（月の数量から）'],
    sales: ['年度の計 × 平均売価（千円）', '', '自動'],
    gross: ['売上 −（納価 × 数量）− ロス（千円）。赤は損', '', '自動'],
    cat: ['POS の中分類（部門の中の分類）', '例: 22 豚肉', '自動（POS の候補から）。「確かめて」はバイヤーが一覧から選ぶ＝確かめ済み'],
    catText: ['分類。候補を取り込んだ部門は一覧から選ぶ', '例: 野菜', '手で書く（候補を取り込む前だけ）'],
    maker: ['メーカー（仕入れ先）', '例: ○○食品', '手で書く'],
    spec: ['規格（量・入り数）', '例: 300g・1パック', '手で書く'],
    rm: ['この行を計画から消す（2回押す）。記録に残る', '', 'バイヤー'],
    newName: ['新しい単品の品名。品名と番号を入れると行になる', '例: 手作りおにぎり', '手で書く'],
    newArea: ['インストアの品はエリアを選ぶ（エリアの中で1つの品）。JAN の品は全社', '例: エリアA', '選ぶ'],
    // 候補の画面
    cRank: ['前年の売上の順位（部門の中）。よく売れた＝続ける、ではない', '', '自動（POS）'],
    cKind: ['JAN の品は全社で1つ。インストアの品は、名前もコードも同じなら全社で1つ・ほかはエリアごと', '', '自動'],
    cCode: ['JAN か、エリアの番号。インストアの番号の「見立て」＝いちばん多くの店が使う番号（決めるのはバイヤー）', '例: 0240846000000（見立て）', '自動（POS）'],
    cLy: ['前年（12か月）の数量と売上。計画の月の手がかり', '', '自動（POS）'],
    cStores: ['前年に売った店の数', '', '自動（POS）'],
    cCheck: ['名前を寄せた・分類が分かれる品。中を見て、合っていれば そのまま足す', '', 'バイヤーが確かめる'],
    cAdd: ['チェックした品を計画に足す（同じ品が計画にあれば足さない）', '', 'バイヤー'],
    cWithLy: ['足すときに、前年の同じ月の数量を月に入れる（あとで直す）', '', 'バイヤー'],
    mPick: ['ずれている店への選び。店に直してもらう＝一覧に載る・同じ品として扱う／別の品＝一覧に載らない', '', 'バイヤー（だれ・いつが残る）'],
    mCode: ['このエリアで使う正しい番号。はじめは見立て（いちばん多くの店が使う番号）', '', 'バイヤーが選ぶ'],
    mKind: ['番号が違う＝同じ品なのに番号がエリアの番号と違う店。同じ番号で名前が違う＝エリアの番号を、別の名前の品に使う店', '', '自動（POS）'],
    cCost: ['原価・値入率と、どこから取ったか（番号表・デリカプランナー・POS）。無い品は「原価なし」', '例: 原価 180・値入 40%・番号表', '自動（惣菜・ベーカリー）'],
    pairDiff: ['同じ名前で ( ) の中（材料・量目など）と番号がエリアで違う品。候補の画面で「合算にする」か「分ける」を選ぶ。合算でも、エリアのチップでは元の名前と番号で分かれて出る', '', 'バイヤーが選ぶ（候補の画面）'],
    cPair: ['エリアで中身が違う品を、全社の1行にまとめる（合算）か、エリアごとの行にする（分ける）か。推奨と根拠を先に出す。押すと計画の行が替わり、「元に戻す」で前の形に戻る（変えた記録が残る）', '', 'バイヤー（だれ・いつが残る）'],
    nameDiff: ['エリアで名前の ( ) の中だけ（玉子の違いなど）か、末尾の「1P」などだけ違う品。全社の1行は、違う所を外した名前。押すと、エリアごとの元の名前と番号が品名の下に出る', '', '自動（POS）'],
    split: ['全社の1行の、このエリアの分。名前と番号はこのエリアの物。月の数は、全社の行の数を前年のこのエリアの割合で分けた物（エリアを足すと全社）', '', '見るだけ（数はエリアのチップ「全社」か「全部」で、全社の行に書く）'],
    pair: ['名前もコードも同じ品で、エリアの行が2つある。見比べて残す方を選ぶと、全社の1行になる（もう片方は消える・記録に残る）', '', 'バイヤー'],
    band: ['準備（薄い青）と実行（濃い青）の期間。点線は日付を入れる前の目安', '帯の真ん中＝動かす・端＝伸び縮み・準備と実行の境＝境だけ（1日ずつ）', 'バイヤー（マウスでつかむ。指やキーは右の日付の欄で）'],
    upFile: ['候補のファイル（部門ごと・候補_年度_部門.json）。何個でも重ねて置ける。同じ物は1回だけ', '', '管理者だけ']
  };
  var tip = null, timer = 0, cur = null, desc = null, extra = null;   // desc: キーで入った欄（読み上げに説明を足す）
  function make() {
    tip = document.createElement('div');
    tip.id = 'helpTip'; tip.className = 'helptip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
    document.body.appendChild(tip);
  }
  function keyOf(t) {
    var e = t && t.closest ? t.closest('[data-help]') : null;
    return e ? { el: e, key: e.getAttribute('data-help') } : null;
  }
  function line(cls, text) { var p = document.createElement('div'); p.className = cls; p.textContent = text; return p; }
  function undesc() { if (desc && desc.getAttribute('aria-describedby') === 'helpTip') desc.removeAttribute('aria-describedby'); desc = null; }
  function show(hit, focused) {
    var h = HELP[hit.key]; if (!h) return;
    undesc();
    cur = hit.el;
    while (tip.firstChild) tip.removeChild(tip.firstChild);
    tip.appendChild(line('h1', h[0]));
    if (h[1]) tip.appendChild(line('h2', h[1]));
    tip.appendChild(line('h3', h[2]));
    var more = extra ? extra(hit.el, hit.key) : null;
    if (more) tip.appendChild(line('h4', more));
    tip.hidden = false;
    var r = hit.el.getBoundingClientRect(), vw = document.documentElement.clientWidth, w = Math.min(340, vw - 16);
    tip.style.maxWidth = w + 'px';
    var th = tip.offsetHeight, below = r.bottom + 6;
    tip.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
    var above = r.top - th - 6;                          // 上に出す（下の行へ打ち進むとき、次の欄を隠さない）
    tip.style.top = (above >= 64 ? above : below + th > window.innerHeight - 8 ? Math.max(8, above) : below) + 'px';
    if (focused && !focused.hasAttribute('aria-describedby')) { focused.setAttribute('aria-describedby', 'helpTip'); desc = focused; }
  }
  function hide() {
    clearTimeout(timer); timer = 0;
    undesc(); cur = null; if (tip) tip.hidden = true;
  }
  function init(o) {
    o = o || {}; extra = o.extra || null;
    if (!tip) make();
    document.addEventListener('mouseover', function (e) {
      var hit = keyOf(e.target);
      if (!hit) { clearTimeout(timer); if (cur && !(document.activeElement && cur.contains(document.activeElement))) hide(); return; }
      if (hit.el === cur) return;
      clearTimeout(timer);
      timer = setTimeout(function () { show(hit, null); }, 350);
    }, { passive: true });
    document.addEventListener('focusin', function (e) { var hit = keyOf(e.target); clearTimeout(timer); if (hit) show(hit, e.target); else hide(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && cur) hide(); });
    // 指で押す画面（スマホ・タブレット）は手を置けない: 見出しなど押しても何も起きない所を押すと出す・もう一度で消す
    document.addEventListener('click', function (e) {
      var hit = keyOf(e.target); if (!hit) return;
      if (e.target.closest('input,select,textarea,button,a,label')) return;
      clearTimeout(timer); if (cur === hit.el && tip && !tip.hidden) hide(); else show(hit, null);
    });
    window.addEventListener('scroll', function () { if (cur && !(document.activeElement && cur.contains(document.activeElement))) hide(); }, { passive: true, capture: true });
  }
  root.KeikakuHelp = { init: init, hide: hide, HELP: HELP };
})(typeof self !== 'undefined' ? self : this);
