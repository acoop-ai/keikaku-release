// 見出し・入れる欄の「ここに何を書くか」（ホバーと、キーで欄に入ったとき）。KeikakuHelp.init({ extra })
//   吹き出しは画面に1つだけ（pointer-events:none・押しの邪魔をしない）。打っている間は何もしない（打つ速さに触れない）。
//   中身: 何か・例・だれが入れるか（自動か手か・どこから）。字は textContent で入れる。
(function (root) {
  'use strict';
  // 鍵 → [何か, 例, 入れ方]
  var HELP = {
    name: ['単品の名前。店のレシートに出る名前に近く', '例: 豚ロース厚切り', '手で書く（候補から足すと POS の名前が入る）'],
    jan: ['JAN の品は JAN（8けたか13けた）。インストアの品は店で登録する番号（02 で始まる）', '例: 4901234567894・0240846000000', '手で書く（候補から足すと入る）'],
    area: ['JAN の品は「全社」で1行。インストアの品はエリアごとに1行（エリアをまたぐと、同じ番号でも別の品になりうるため）', '例: 全社・エリアA', '自動（番号の形から）。インストアの品はエリアを選ぶ'],
    price: ['1個あたりの平均の売り値（税抜）', '例: 198', '手で書く（候補から足すと、前年の POS の平均売価が入る）'],
    cost: ['1個あたりの納価（仕入れ値）', '例: 120', '手で書く'],
    loss: ['廃棄・値引きで失う割合。生鮮（農産・畜産・水産・惣菜）は空だと橙', '例: 3.5', '手で書く（グロッサリーは 0 から）'],
    m: ['その月に全店で売る数量の計画', '例: 1,200', '手で書く（候補から「前年の数量を月に入れる」で足すと、前年の同じ月が入る）'],
    prep: ['準備の月（1〜3月）。年計・売上には入らない。空でよい', '', '手で書く（書かなくてよい）'],
    qty: ['4月〜翌3月の数量の合計', '', '自動（月の数量から）'],
    sales: ['年計 × 平均売価（千円）', '', '自動'],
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
    cKind: ['JAN の品は全社で1つ。インストアの品はエリアごと', '', '自動'],
    cCode: ['JAN か、エリアの番号。インストアの番号の「見立て」＝いちばん多くの店が使う番号（決めるのはバイヤー）', '例: 0240846000000（見立て）', '自動（POS）'],
    cLy: ['前年（12か月）の数量と売上。計画の月の手がかり', '', '自動（POS）'],
    cStores: ['前年に売った店の数', '', '自動（POS）'],
    cCheck: ['名前を寄せた・分類が分かれる品。中を見て、合っていれば そのまま足す', '', 'バイヤーが確かめる'],
    cAdd: ['チェックした品を計画に足す（同じ品が計画にあれば足さない）', '', 'バイヤー'],
    cWithLy: ['足すときに、前年の同じ月の数量を月に入れる（あとで直す）', '', 'バイヤー'],
    mPick: ['ずれている店への選び。店に直してもらう＝一覧に載る・同じ品として扱う／別の品＝一覧に載らない', '', 'バイヤー（だれ・いつが残る）'],
    mCode: ['このエリアで使う正しい番号。はじめは見立て（いちばん多くの店が使う番号）', '', 'バイヤーが選ぶ'],
    mKind: ['番号が違う＝同じ品なのに番号がエリアの番号と違う店。同じ番号で名前が違う＝エリアの番号を、別の名前の品に使う店', '', '自動（POS）'],
    lLink: ['ほかのエリアの同じ品と結ぶと、全社でまとめて見られる。外すこともできる', '', 'バイヤーが選んだときだけ'],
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
