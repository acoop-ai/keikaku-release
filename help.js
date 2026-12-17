// 見出し・入れる欄の「ここに何を書くか」（ホバーと、キーで欄に入ったとき）。KeikakuHelp.init({ extra })・KeikakuHelp.set(ログインの返事の help)
//   吹き出しは画面に1つだけ（pointer-events:none・押しの邪魔をしない）。打っている間は何もしない（打つ速さに触れない）。
//   中身: 何か・例・だれが入れるか（自動か手か・どこから）。字は textContent で入れる。
//   中身は窓口から（届く前・届かなかったときは、説明を出さないだけ）。
(function (root) {
  'use strict';
  // 鍵 → [何か, 例, 入れ方]。字は公開の画面に置かず、ログインの返事で窓口から受け取る（KeikakuHelp.set・原本 guide/help.json）
  var HELP = Object.create(null);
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
  function set(h) {
    HELP = Object.create(null);
    if (!h || typeof h !== 'object') return 0;
    var n = 0;
    Object.keys(h).forEach(function (k) {
      var v = h[k];
      if (!/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(k) || !Array.isArray(v) || v.length !== 3) return;
      if (v.some(function (x) { return typeof x !== 'string' || x.length > 300; })) return;
      HELP[k] = [v[0], v[1], v[2]]; n++;
    });
    return n;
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
  root.KeikakuHelp = { init: init, hide: hide, set: set, has: function (k) { return !!HELP[k]; } };
})(typeof self !== 'undefined' ? self : this);
