// 計画実行（段1）の入口: 窓口（GAS）とのやりとり・ログイン・利用ガイド・ヘッダの釦。表の中身は room.js（KeikakuRoom）。
//   窓口の形はヒッスルと同じ { action, args:[{…}], session, requestId } → { result } か { error, code }。
//   利用ガイドの本文（窓口が返す HTML）は、決まったタグと属性だけを残してから出す（sanitizeGuide）。
//   ポータルなどから ?guide=1 で開くと、ログインのあとに利用ガイドを開く（スマホのログインで同じタブが Google へ移っても、タブの中に覚えておく）。
(function () {
  'use strict';
  var C = window.APP_CONFIG || {};
  var L = window.KeikakuLogin, Room = window.KeikakuRoom;
  var SESSION_KEY = 'keikaku-session-v1', GUIDE_FLAG = 'keikaku-open-guide';
  var FRONT = '0.2.7';
  var $ = function (id) { return document.getElementById(id); };
  var el = Room.el, clear = Room.clear;
  var state = { session: '', me: null, guideLoaded: false, mounted: false, guide: null };   // guide: ログインの返事で先に受け取った利用ガイド（開いている間だけ・端末に残さない）
  window.__keikakuTrips = 0;                       // 窓口の往復の数（速さの表で数える）
  try { if (/[?&]guide=1\b/.test(location.search)) sessionStorage.setItem(GUIDE_FLAG, '1'); } catch (_) { /* 覚えられない端末では開いたときだけ */ }

  // ---------- 待ち（ミツバチの部品・_共通\ミツバチ の写し。0.3 秒より長いときだけカード・8 秒で「時間がかかっています」） ----------
  //   出す所: 開く・ログインの幕・利用ガイドの読み込み・候補の読み込み・取り込みの段の頭・やり直せば直るエラー・空。
  //   出さない所: 釦の中の印・欄ごとの自動保存・表の中・人が直すエラー（入力・権限）。読めない端末では字だけで待つ。
  //   長い書き込み（取り込み・候補から足す・消す・エリアの組を選ぶ・0.2.5）: 30 秒で打ち切らない。8 秒・30 秒は字だけ（窓口の上限 6 分＋余裕で止める）。
  var MB = window.Mitsubachi || null;
  var busyH = null;
  var SLOW_LONG = '時間がかかっています（窓口が書いています。このまま待ってください）…', AFTER30 = '30 秒を超えました。書き終わるまで待っています（途中で止めません）…';
  function busy(on, text, opt) {
    var v = $('busy'); if (busyH) { busyH.end(); busyH = null; }
    clear(v); v.classList.remove('on');
    if (!on) { v.hidden = true; return; }
    v.hidden = false;   // 0.3 秒までは透明の幕（押せないだけ）・カードが出たら薄い影
    var long = !!(opt && opt.long), t30 = 0;
    if (MB) {
      var h = MB.wait(v, { text: text || '読み込み中…', slowText: long ? SLOW_LONG : undefined, onShown: function () { v.classList.add('on'); } });
      if (long) t30 = setTimeout(function () { if (h.sub) h.sub.textContent = AFTER30; }, 30000);
      busyH = { end: function () { clearTimeout(t30); h.end(); }, stage: function (x) { h.stage(x); } };
      return;
    }
    var t = el('span', { text: text || '読み込み中…' });
    v.appendChild(el('div', { class: 'vcard' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), t));
    var t3 = setTimeout(function () { v.classList.add('on'); }, 300), t8 = setTimeout(function () { t.textContent = (text || '読み込み中…') + (long ? '（時間がかかっています。このまま待ってください）' : '（時間がかかっています）'); }, 8000);
    if (long) t30 = setTimeout(function () { t.textContent = (text || '') + '（' + AFTER30 + '）'; }, 30000);
    busyH = { end: function () { clearTimeout(t3); clearTimeout(t8); clearTimeout(t30); }, stage: function (x) { t.textContent = x; } };
  }
  /** やり直せば直るエラー（つながらない・30 秒・混雑）を幕に: 困り顔・理由・「もう一度」（押すたびに入れ替わる書き込みは「表を読み直す」＝label） */
  function busyRetry(title, text, again, label) {
    busy(false); var v = $('busy'); v.hidden = false; v.classList.add('on');
    var go = function () { busy(false); again(); };
    if (MB) { MB.error(v, { title: title, text: text, retryLabel: label || 'もう一度', onRetry: go }); return; }
    v.appendChild(el('div', { class: 'vcard' }, el('b', { text: title }), el('p', { text: text }), el('button', { type: 'button', class: 'btn pri', text: label || 'もう一度', on: { click: go } })));
  }
  /** やり直せば直るエラーか（つながらない・30 秒たっても返事が無い・混んでいる） */
  function retryable(e) { return !!e && (e.code === 'TIMEOUT' || e.code === 'NET' || e.code === 'BUSY'); }
  function rid() { var a = new Uint8Array(8); crypto.getRandomValues(a); return 'req-' + Date.now().toString(36) + '-' + Array.prototype.map.call(a, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }

  // ---------- 窓口 ----------
  // 長い書き込み（窓口で途中で止められない）: 30 秒で打ち切らない（窓口の上限 6 分＋余裕）。届いたか分からないまま送り直さない（BUSY＝鍵で断られたときだけ api が送り直す）
  var LONG = { importCandidates: 1, pullCandidatesNow: 1, applyImport: 1, addFromCandidates: 1, removeItem: 1, removeStep: 1, setPair: 1, keepRow: 1 };
  var LONG_MS = 390000;
  async function callGAS(action, arg) {
    if (!C.gasUrl) { var e0 = new Error('窓口のアドレスが設定されていません（公開の準備の前）。'); e0.code = 'SETUP'; throw e0; }
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var long = LONG[action] === 1;
    var stop = setTimeout(function () { if (ctl) ctl.abort(); }, long ? LONG_MS : 30000);
    window.__keikakuTrips++;
    try {
      var res = await fetch(C.gasUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: action, args: [arg || {}], session: state.session, requestId: rid() }), signal: ctl ? ctl.signal : undefined, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      var j = await res.json();
      if (j && j.error) { var e = new Error(j.error); e.code = j.code || 'ERROR'; throw e; }
      if (!j || !('result' in j)) { var e1 = new Error('窓口の返事を読めませんでした。'); e1.code = 'ERROR'; throw e1; }
      return j.result;
    } catch (err) {
      if (err && err.name === 'AbortError') { var e2 = new Error(long ? '窓口の返事が6分ありませんでした。書けたかどうかは、表を読み直すと分かります。' : '窓口の返事が30秒ありませんでした。少し待ってから、もう一度お試しください。'); e2.code = 'TIMEOUT'; throw e2; }
      if (err && (err.name === 'TypeError' || err.name === 'SyntaxError') && !err.code) { var e3 = new Error('窓口につながりませんでした。通信を確かめて、もう一度お試しください。'); e3.code = 'NET'; throw e3; }
      throw err;
    } finally { clearTimeout(stop); }
  }
  /** 届かない・混んでいるときは、少し待って同じ送りをもう一度（書く送りは opId つきなので二重には効かない） */
  async function api(action, arg) {
    for (var n = 0; ; n++) {
      try { return await callGAS(action, arg); }
      catch (e) {
        var again = (e.code === 'NET' && n < 2) || (e.code === 'BUSY' && n < 1);
        if (e.code === 'SESSION') { forgetSession(); showLogin('ログインの期限が切れました。もう一度ログインしてください（書いた所は、保存できた所まで残っています）。'); }
        if (!again) throw e;
        await new Promise(function (ok) { setTimeout(ok, 700 * (n + 1)); });
      }
    }
  }

  // ---------- ログイン ----------
  function saveSession(s) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (_) { /* 覚えられない端末では、開いている間だけ */ } }
  function loadSession() { try { var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); return s && typeof s.token === 'string' && s.exp > Date.now() + 60000 ? s : null; } catch (_) { return null; } }
  function forgetSession() {
    state.session = ''; state.guide = null; state.guideLoaded = false;
    if (window.KeikakuHelp) window.KeikakuHelp.set(null);
    try { localStorage.removeItem(SESSION_KEY); } catch (_) { /* 無くてよい */ }
  }
  function showLogin(msg) {
    $('loginBox').hidden = false;
    $('loginErr').textContent = msg || '';
    var box = $('accounts'); clear(box);
    if (C.dev && Array.isArray(C.devAccounts)) {
      box.appendChild(el('p', { class: 'hint', text: '確かめ用（作り物のアカウント）:' }));
      C.devAccounts.forEach(function (a) { box.appendChild(el('button', { type: 'button', class: 'btn', 'data-token': a.token, text: a.label, on: { click: function () { startSession(a.token); } } })); });
      return;
    }
    var d = L.detectBrowser(navigator.userAgent, matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    var adv = L.inAppAdvice(d);
    if (adv) {
      box.appendChild(el('p', { class: 'bad', text: adv.title }));
      box.appendChild(el('p', { class: 'hint', text: adv.text }));
      if (adv.action === 'chrome') box.appendChild(el('a', { class: 'btn pri', href: L.chromeIntentUrl(location.href), text: 'Chrome で開く' }));
      else box.appendChild(el('button', { type: 'button', class: 'btn', text: 'この画面のアドレスを写す', on: { click: function () { try { navigator.clipboard.writeText(location.origin + location.pathname); $('loginErr').textContent = '写しました。' + adv.browser + ' に貼って開いてください。'; } catch (_) { /* 写せない端末 */ } } } }));
      return;
    }
    box.appendChild(el('button', { type: 'button', class: 'btn pri', id: 'googleLogin', text: 'Google でログイン（会社のアカウント）', on: { click: googleLogin } }));
  }
  /** ログインの返事に一緒に来る物（欄の説明・利用ガイド）を受け取る。前の窓口（届かない）なら、説明は出さず、ガイドは押したときに取りに行く */
  function takeExtras(d) {
    if (!d) return;
    if (d.help && window.KeikakuHelp) window.KeikakuHelp.set(d.help);
    if (d.guide && typeof d.guide.html === 'string') { state.guide = { title: String(d.guide.title || ''), html: d.guide.html }; state.guideLoaded = false; }
    delete d.help; delete d.guide;
  }
  async function startSession(accessToken) {
    $('loginErr').textContent = '';
    busy(true, 'ログインしています…');
    try {
      var d = await callGAS('startSession', { accessToken: accessToken, withPlan: true });
      takeExtras(d);
      state.session = d.session;
      saveSession({ token: d.session, exp: d.expiresAt, me: d.me });
      afterLogin(d.me, d.plan);
      busy(false);
    } catch (e) {
      busy(false);
      if (retryable(e)) busyRetry('ログインできませんでした', e.message, function () { startSession(accessToken); });
      else $('loginErr').textContent = e.message;
    }
  }
  var clientId = '';
  async function googleLogin() {
    try {
      if (!clientId) { var b = await callGAS('bootstrap', {}); clientId = b.clientId; }
      if (!clientId) throw new Error('ログインの設定（Client ID）が窓口にありません。');
      var mode = L.chooseMode({ ua: navigator.userAgent, standalone: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, redirectUri: C.oauthRedirectUri, origin: location.origin, hasUnsaved: !!(state.mounted && Room.unsaved()) });
      if (mode.mode === 'redirect') { var st = L.randomState(crypto); L.rememberState(localStorage, st, Date.now()); location.assign(L.buildRedirectUrl(clientId, C.oauthRedirectUri, st)); return; }
      await loadGis();
      var tc = google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: 'openid email profile', prompt: 'select_account', callback: function (r) { if (r && r.access_token) startSession(r.access_token); else $('loginErr').textContent = 'ログインできませんでした。'; }, error_callback: function (er) { $('loginErr').textContent = er && er.type === 'popup_failed_to_open' ? 'ログインの窓が開けませんでした。ブラウザの「ポップアップを止める」を外してから、もう一度押してください。' : 'ログインを止めました。'; } });
      tc.requestAccessToken();
    } catch (e) { $('loginErr').textContent = e.message; }
  }
  function loadGis() { return new Promise(function (ok, ng) { if (window.google && google.accounts && google.accounts.oauth2) return ok(); var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = function () { ok(); }; s.onerror = function () { ng(new Error('Google のログインの部品を読めませんでした。通信を確かめてください。')); }; document.head.appendChild(s); }); }
  function afterLogin(me, plan) {
    state.me = me;
    $('loginBox').hidden = true;
    $('who').textContent = me.email + '（' + me.roleLabel + '）';
    $('logout').hidden = false;
    var first = !state.mounted;
    Room.mount({ api: api, data: plan, now: nowOf(), els: { room: $('room'), now: $('now'), save: $('save'), tree: $('tree'), depts: $('depts'), side: $('side'), q: $('q'), back: $('back'), backText: $('backText'), top: $('totop'), year: $('hYear') }, hooks: { openGuide: openGuide, onNavigate: closeSide, onRendered: onRendered, wait: bigWait, waitError: busyRetry } });
    state.mounted = true;
    if (first) window.__keikakuPerf = { loggedIn: performance.now() };
    var g = false; try { g = sessionStorage.getItem(GUIDE_FLAG) === '1'; sessionStorage.removeItem(GUIDE_FLAG); } catch (_) { /* 無くてよい */ }
    if (g) openGuide();
  }
  /** 画面ぜんたいの待ち（真ん中のカード・待ちの表示はこれ1つ）。long＝長い書き込み（30 秒で止めない） → { end, stage } */
  function bigWait(text, long) { busy(true, text, { long: long !== false }); var mine = busyH; return { end: function () { if (busyH === mine) busy(false); }, stage: function (x) { if (busyH === mine && mine.stage) mine.stage(x); } }; }
  /** いまの日（確かめ用のサーバーだけ ?now=2027-02-10 で決められる） */
  function nowOf() { var m = C.dev && /[?&]now=(\d{4})-(\d{2})-(\d{2})/.exec(location.search); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9) : new Date(); }
  function onRendered(view) { var p = window.__keikakuPerf || (window.__keikakuPerf = {}); if (!p.firstTable) p.firstTable = performance.now(); p.last = { view: view, at: performance.now() }; }
  async function resume() {
    if (!C.dev && location.hash && /access_token|error=/.test(location.hash)) {
      var got = L.consumeRedirect(location.hash, localStorage, Date.now());
      history.replaceState(null, '', location.pathname + location.search);
      if (got && got.accessToken) return startSession(got.accessToken);
      if (got && got.error) return showLogin('ログインできませんでした（' + got.error + '）。もう一度お試しください。');
    }
    if (!C.dev && !C.gasUrl) return showLogin('窓口のアドレスが設定されていません（公開の準備の前）。');
    var s = loadSession();
    if (!s) return showLogin();
    state.session = s.token;
    busy(true, '計画を読んでいます…');
    try { var plan = await api('getPlan', { withHelp: true }); takeExtras(plan); busy(false); afterLogin(plan.me || s.me, plan); }
    catch (e) {
      busy(false);
      if (e.code === 'SESSION') return;
      if (retryable(e)) return busyRetry('開けませんでした', e.message, resume);
      var room = $('room'); clear(room);
      room.appendChild(el('div', { class: 'stage' }, el('h3', { class: 'bad', text: '開けませんでした' }), el('p', { class: 'note', text: e.message }),
        el('div', { class: 'acts' }, el('button', { type: 'button', class: 'btn pri', text: 'もう一度', on: { click: function () { location.reload(); } } }))));
    }
  }
  async function logout() {
    $('logout').disabled = true;
    try { await Room.flush(); await callGAS('endSession', {}); } catch (_) { /* 札を捨てるだけでよい */ }
    forgetSession(); location.replace(location.pathname);
  }

  // ---------- 利用ガイド（ログインした人にだけ窓口が渡す・管理者だけの節は窓口が外す） ----------
  var SVG = 'http://www.w3.org/2000/svg';
  var GEO = ['x', 'y', 'width', 'height', 'rx', 'd', 'viewBox', 'cx', 'cy', 'r'];
  var ALLOW = {
    SECTION: ['id', 'data-role'], H3: [], H4: [], P: [], UL: [], OL: [], LI: [], STRONG: [], B: [], BR: [], SPAN: ['class'], FIGURE: ['class'], FIGCAPTION: [],
    BUTTON: ['type', 'data-go'], TABLE: [], THEAD: [], TBODY: [], TR: [], TH: [], TD: [],
    svg: ['viewBox', 'role', 'aria-label', 'class'], rect: GEO.concat('class'), text: ['x', 'y', 'class'], path: ['d', 'class'], circle: ['cx', 'cy', 'r', 'class'], g: ['class']
  };
  function attrOk(a, v) {
    if (a === 'data-go') return /^(cand|mis|fix|link|plan|check|steps|admin|upload|xout|xin|now)$/.test(v);
    if (a === 'type') return v === 'button';
    if (a === 'id') return /^g-[a-z0-9-]{1,30}$/.test(v);
    if (a === 'data-role') return v === 'admin';
    if (a === 'class') return /^[a-z0-9 -]{0,60}$/.test(v);
    if (a === 'role') return v === 'img';
    if (a === 'd' || a === 'viewBox') return /^[MLHVCSQTAZmlhvcsqtaz0-9 .,-]{0,600}$/.test(v);
    if (GEO.indexOf(a) >= 0) return /^-?\d+(\.\d+)?$/.test(v);
    return a === 'aria-label' && v.length < 200;
  }
  function sanitizeGuide(html) {
    var doc = new DOMParser().parseFromString('<div>' + String(html || '') + '</div>', 'text/html');
    function walk(node, out) {
      Array.prototype.forEach.call(node.childNodes, function (n) {
        if (n.nodeType === 3) { out.appendChild(document.createTextNode(n.nodeValue)); return; }
        if (n.nodeType !== 1) return;
        var isSvg = n.namespaceURI === SVG; var name = isSvg ? n.localName : n.tagName;
        var allow = ALLOW[name];
        if (!allow) { walk(n, out); return; }        // 知らないタグは中の字だけ残す
        var e = isSvg ? document.createElementNS(SVG, name) : document.createElement(name);
        allow.forEach(function (a) { if (n.hasAttribute(a)) { var v = n.getAttribute(a); if (attrOk(a, v)) e.setAttribute(a, v); } });
        walk(n, e); out.appendChild(e);
      });
    }
    var frag = document.createDocumentFragment();
    walk(doc.body.firstChild, frag);
    return frag;
  }
  var lastFocus = null, guideBusy = false, guideWired = false, gPin = '';   // gPin: 目次で選んだ・戻ってきた節（自分で送るまで、その節を今いる所にする）
  function openGuide(sec, scrollTop) {
    lastFocus = document.activeElement;
    $('guideBox').hidden = false; $('guideClose').focus();
    if (state.guideLoaded) { placeGuide(sec, scrollTop); return; }
    if (!guideBusy) loadGuide(sec, scrollTop);
  }
  function placeGuide(sec, scrollTop) {
    var body = $('guideBody');
    if (typeof scrollTop === 'number') { body.scrollTop = scrollTop; gPin = sec || ''; guideSpy(gPin || undefined); }
    else if (sec && document.getElementById(sec)) guideScroll(document.getElementById(sec));
  }
  async function loadGuide(sec, scrollTop) {
    if (state.guide) { showGuide(state.guide, sec, scrollTop); return; }   // ログインの返事で受け取った物（窓口の往復 0・待ちなし）
    var body0 = $('guideBody'); clear(body0); guideBusy = true;
    var gw = MB ? MB.wait(body0, { text: '利用ガイドを読んでいます…' }) : null;
    if (!gw) body0.appendChild(el('p', { class: 'inwait' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), '利用ガイドを読んでいます…'));
    try {
      var d = await api('getGuide', {});
      if (gw) gw.end();
      if (!state.session) return;                // 待つ間に札を捨てた（前の人の物を出さない）
      state.guide = { title: String(d.title || ''), html: String(d.html || '') };
      showGuide(state.guide, sec, scrollTop);
    } catch (e) {
      if (gw) gw.end();
      var body2 = $('guideBody'); clear(body2);
      if (MB && retryable(e)) MB.error(body2, { title: '利用ガイドを開けませんでした', text: e.message, retryLabel: 'もう一度', onRetry: function () { loadGuide(sec, scrollTop); } });
      else {
        body2.appendChild(el('p', { class: 'bad', text: '利用ガイドを開けませんでした。' + e.message }));
        body2.appendChild(el('button', { type: 'button', class: 'btn', text: 'もう一度', on: { click: function () { loadGuide(sec, scrollTop); } } }));
      }
    } finally { guideBusy = false; }
  }
  /** 利用ガイドを本文の欄に組み立てる（決まったタグと属性だけ残す） */
  function showGuide(d, sec, scrollTop) {
    var body = $('guideBody'); clear(body); body.appendChild(sanitizeGuide(d.html));
    if (MB) { var pk = el('div', { class: 'gbee' }); body.appendChild(pk); MB.picker(pk, { label: '待つ間のハチの絵' }); }
    body.appendChild(el('p', { class: 'ai-g', text: '生成物の作成にAIを利用しています。' }));
    $('guideTitle').textContent = d.title || '計画実行利用ガイド';
    var nav = $('guideNav'); clear(nav);
    body.querySelectorAll('section').forEach(function (s, i) { var h = s.querySelector('h3'); if (!h) return; if (!s.id) s.id = 'g-' + i; nav.appendChild(el('a', { href: '#' + s.id, 'data-g': s.id, text: h.textContent, on: { click: function (e) { e.preventDefault(); guideScroll(s); } } })); });
    body.querySelectorAll('button[data-go]').forEach(function (b) {
      b.addEventListener('click', function () {
        var s = b.closest('section'); var top = $('guideBody').scrollTop;
        closeGuide(true); Room.jump(b.getAttribute('data-go'), s ? s.id : '', top);
      });
    });
    if (!guideWired) {                           // 本文の欄は1つ（ログインし直して組み立て直しても、見張りは1回だけ付ける）
      guideWired = true;
      body.addEventListener('scroll', function () { guideSpy(gPin || undefined); }, { passive: true });
      ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) { body.addEventListener(ev, function () { gPin = ''; }, { passive: true }); });
    }
    state.guideLoaded = true; guideSpy(); placeGuide(sec, scrollTop);
  }
  function guideScroll(sec) { var body = $('guideBody'); gPin = sec.id; body.scrollTop = body.scrollTop + sec.getBoundingClientRect().top - body.getBoundingClientRect().top - 8; guideSpy(sec.id); }
  function guideSpy(force) {
    var body = $('guideBody'); var top = body.getBoundingClientRect().top + 30; var cur = typeof force === 'string' ? force : '';
    var secs = body.querySelectorAll('section');
    if (!cur && body.scrollTop + body.clientHeight >= body.scrollHeight - 4 && secs.length) {   // いちばん下では、見えている最後の節
      var bottom = body.getBoundingClientRect().bottom; secs.forEach(function (s) { if (s.getBoundingClientRect().top < bottom - 40) cur = s.id; });
    }
    if (!cur) secs.forEach(function (s) { if (s.getBoundingClientRect().top <= top) cur = s.id; });
    if (!cur && secs.length) cur = secs[0].id;
    $('guideNav').querySelectorAll('a').forEach(function (a) { a.setAttribute('aria-current', a.getAttribute('data-g') === cur ? 'true' : 'false'); });
  }
  function closeGuide(jumping) { $('guideBox').hidden = true; if (!jumping && lastFocus && lastFocus.focus) lastFocus.focus(); }

  // ---------- ヘッダ・サイド ----------
  function closeSide() { $('side').classList.remove('open'); $('menu').setAttribute('aria-expanded', 'false'); }
  $('menu').addEventListener('click', function () { var o = !$('side').classList.contains('open'); $('side').classList.toggle('open', o); $('menu').setAttribute('aria-expanded', String(o)); });
  $('guideBtn').addEventListener('click', function () { if (!state.session) { showLogin('利用ガイドは、ログインしてから開きます。'); return; } openGuide(); });
  $('guideClose').addEventListener('click', function () { closeGuide(); });
  $('logout').addEventListener('click', logout);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('guideBox').hidden) closeGuide(); });
  $('build').textContent = '画面 ' + FRONT;
  resume();
})();
