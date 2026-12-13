/* Target Rush: live multiplayer (host & join with a 5-character code).
 * Devices talk through a public MQTT relay. The host's device is the referee:
 * it keeps the room state and publishes it to <ns>/<CODE>/state whenever it changes
 * (and every 15s). Everyone else sends hello/join/picks/results to <ns>/<CODE>/to-host.
 * The public relay doesn't keep retained messages, so joiners say hello and the host replies. */
(function () {
  'use strict';
  var TR = window.TR, $ = TR.$, fmt = TR.fmt, esc = TR.esc;
  var BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var NS = 'targetrush-gh/v1/';
  var ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var MAXP = 8;

  var myId = sessionStorage.getItem('tr.mpid');
  if (!myId) { myId = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('tr.mpid', myId); }

  var M = fresh();
  function fresh() { return { client: null, code: null, isHost: false, state: null, view: null, applied: { round: 0 }, seen: {}, sheetRound: 0, results: {}, joining: false }; }
  function T(sub) { return NS + M.code + '/' + sub; }

  // ---------- library & connection ----------
  var libP = null;
  function loadLib() {
    if (window.mqtt) return Promise.resolve();
    if (libP) return libP;
    libP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = 'mqtt.min.js';
      s.onload = function () { res(); }; s.onerror = function () { libP = null; rej(new Error('lib')); };
      document.head.appendChild(s);
    });
    return libP;
  }
  function connectTo(url, will, extra) {
    return new Promise(function (res, rej) {
      var opts = Object.assign({ clientId: 'tr_' + myId + '_' + Math.random().toString(36).slice(2, 6), clean: true, keepalive: 20, reconnectPeriod: 2000, connectTimeout: 7000, will: will }, extra || {});
      var c = window.mqtt.connect(url, opts);
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; c.end(true); rej(new Error('timeout')); } }, 8000);
      c.once('connect', function () { if (done) return; done = true; clearTimeout(to); res(c); });
      c.once('error', function (e) { if (done) return; done = true; clearTimeout(to); c.end(true); rej(e); });
    });
  }
  function publish(topic, obj, retain) {
    if (!M.client) return;
    M.client.publish(topic, obj === '' ? '' : JSON.stringify(obj), { qos: 1, retain: !!retain });
  }
  function nameOf(id) { var p = M.state && M.state.players.find(function (x) { return x.id === id; }); return p ? p.name : 'Someone'; }
  function getName() {
    var n = ($('#mpName').value || TR.settings.name || '').trim().slice(0, 14);
    return n;
  }
  function saveName(n) { TR.settings.name = n; TR.store.set('settings', TR.settings); }

  // ---------- hosting ----------
  // The room code's first character says which relay the room lives on, so joiners always use the same one.
  function brokerFor(code) { return ALPHA.indexOf(code.charAt(0)) < 16 ? 0 : 1; }
  function makeCode(bi) {
    var c = ALPHA.charAt(bi * 16 + Math.floor(Math.random() * 16));
    for (var i = 0; i < 4; i++) c += ALPHA.charAt(Math.floor(Math.random() * ALPHA.length));
    return c;
  }
  async function host() {
    if (M.client || M.hosting) return;
    var name = getName();
    if (!name) { TR.toast('Type your name first'); $('#mpName').focus(); return; }
    saveName(name);
    M.hosting = true;
    TR.toast('Opening a game room…');
    try {
      await loadLib();
      var client = null, code = null;
      for (var bi = 0; bi < BROKERS.length && !client; bi++) {
        code = makeCode(bi); M.code = code;
        try {
          // a persistent session: if this page is paused (phone locked, app switched),
          // the relay keeps joins and results for us and delivers them when we're back
          client = await connectTo(BROKERS[bi], { topic: T('hostgone'), payload: '1', qos: 1, retain: false },
            { clientId: 'trh_' + code + '_' + myId, clean: false });
        } catch (e) { client = null; }
      }
      if (!client) { M = fresh(); TR.toast("Couldn't reach the game server. Check your connection and try again."); return; }
      M = fresh(); M.code = code; M.isHost = true; M.client = client;
      M.state = {
        v: 1, code: code, host: myId, seq: 0, phase: 'lobby', round: 0, rd: null, results: {},
        settings: { game: TR.settings.mpGame || 'numbers', rounds: TR.settings.mpRounds || 5, timer: TR.settings.timer },
        players: [{ id: myId, name: name, online: true }]
      };
      client.on('message', function (topic, payload) {
        if (topic !== T('to-host')) return;
        try { hostHandle(JSON.parse(payload.toString())); } catch (e) { }
      });
      client.subscribe(T('to-host'), { qos: 1 });
      client.on('connect', function () { client.subscribe(T('to-host'), { qos: 1 }); publishState(); });   // after a reconnect
      history.replaceState(null, '', location.pathname);
      publishState();
      M.beat = setInterval(function () { if (M.isHost && M.client && M.client.connected) { M.state.seq++; publish(T('state'), M.state, false); } }, 10000);
      wake(true);
    } catch (e) {
      M = fresh(); TR.toast('Something went wrong opening the room: ' + (e && e.message || e));
    }
  }

  function publishState() {
    if (!M.isHost) return;
    M.state.seq++;
    publish(T('state'), M.state, false);
    apply(JSON.parse(JSON.stringify(M.state)));
  }

  function onlinePlayers() { return M.state.players.filter(function (p) { return p.online; }); }
  function newRound(n) {
    var s = M.state, on = onlinePlayers();
    var kind = s.settings.game === 'mix' ? (n % 2 ? 'letters' : 'numbers') : s.settings.game;
    return { kind: kind, picker: on[(n - 1) % on.length].id, nums: null, target: null, letters: [] };
  }

  function hostHandle(m) {
    var s = M.state; if (!s || !m || !m.id) return;
    if (m.t === 'hello') { publish(T('state'), M.state, false); return; }
    var p = s.players.find(function (x) { return x.id === m.id; });
    if (m.t === 'join') {
      var nm = String(m.name || 'Player').slice(0, 14);
      if (p) { p.online = true; p.name = nm; }
      else if (s.phase === 'lobby' && s.players.length < MAXP) s.players.push({ id: m.id, name: nm, online: true });
      else return;
      publishState();
    } else if (m.t === 'gone' || m.t === 'bye') {
      if (!p || m.id === s.host) return;
      if (m.t === 'bye' && s.phase === 'lobby') s.players = s.players.filter(function (x) { return x.id !== m.id; });
      else p.online = false;
      if (s.phase === 'playing' && s.rd && s.rd.picker === m.id && !roundReady(s.rd)) { s.rd.picker = s.host; s.rd.letters = []; }
      publishState();
      TR.toast(p.name + ' left');
    } else if (m.t === 'pick') {
      var rd = s.rd;
      if (s.phase !== 'playing' || !rd || rd.picker !== m.id || m.round !== s.round) return;
      if (rd.kind === 'numbers' && !rd.nums && m.nums && m.nums.length === 6) { rd.nums = m.nums; rd.target = m.target; }
      else if (rd.kind === 'letters' && m.letters) { rd.letters = rd.letters.concat(m.letters).slice(0, 9); }
      else return;
      publishState();
    } else if (m.t === 'result') {
      if (!p || m.round !== s.round) return;
      (s.results[m.round] = s.results[m.round] || {})[m.id] = m.rec;
      publishState();
    }
  }
  function roundReady(rd) { return rd.kind === 'numbers' ? !!rd.nums : rd.letters.length >= 9; }

  function toHost(m) {
    m.id = myId;
    if (M.isHost) hostHandle(m); else publish(T('to-host'), m, false);
  }

  // host controls
  function setSetting(key, val) {
    if (!M.isHost || M.state.phase !== 'lobby') return;
    M.state.settings[key] = key === 'game' ? val : +val;
    if (key === 'game') TR.settings.mpGame = val; if (key === 'rounds') TR.settings.mpRounds = +val;
    TR.store.set('settings', TR.settings);
    TR.sfx.tap(); publishState();
  }
  function startGame() {
    if (!M.isHost) return;
    if (onlinePlayers().length < 2) { TR.toast('Wait for at least one friend to join'); return; }
    var s = M.state; s.phase = 'playing'; s.round = 1; s.results = {}; s.rd = newRound(1);
    publishState();
  }
  function nextRound() {
    if (!M.isHost) return;
    var s = M.state;
    if (s.round >= s.settings.rounds) { s.phase = 'final'; s.rd = null; }
    else { s.round++; s.rd = newRound(s.round); }
    publishState();
  }
  function backToLobby() {
    if (!M.isHost) return;
    var s = M.state; s.phase = 'lobby'; s.round = 0; s.rd = null; s.results = {};
    s.players = s.players.filter(function (p) { return p.online; });
    publishState();
  }

  // ---------- joining ----------
  function openJoin(code) {
    $('#joinName').value = TR.settings.name || '';
    $('#joinCode').value = (code || '').toUpperCase();
    $('#joinErr').textContent = '';
    $('#joinOverlay').hidden = false;
    setTimeout(function () { (($('#joinName').value ? $('#joinCode') : $('#joinName'))).focus(); }, 50);
  }

  async function join() {
    if (M.joining) return;
    var name = $('#joinName').value.trim().slice(0, 14);
    var code = $('#joinCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!name) { $('#joinErr').textContent = 'Type your name'; return; }
    if (code.length !== 5 || code.split('').some(function (c) { return ALPHA.indexOf(c) < 0; })) { $('#joinErr').textContent = 'That code doesn\'t look right. Codes are 5 letters/numbers (no 0, O, 1 or I).'; return; }
    saveName(name); $('#mpName').value = name;
    if (M.client) leave(true);
    M = fresh(); M.code = code; M.joining = true;
    var token = M.token = Math.random();
    var alive = function () { return M.token === token && !$('#joinOverlay').hidden; };
    $('#joinGo').disabled = true; status('Connecting…');
    try {
      await loadLib();
      var client;
      try { client = await connectTo(BROKERS[brokerFor(code)], { topic: T('to-host'), payload: JSON.stringify({ t: 'gone', id: myId }), qos: 1, retain: false }); }
      catch (e) { fail("Couldn't reach the game server. Check your internet connection (some Wi-Fi networks block games like this; try mobile data)."); return; }
      if (!alive()) { client.end(true); return; }
      M.client = client;
      var found = await new Promise(function (res) {
        var t0 = Date.now(), iv;
        client.on('message', function (topic, payload) {
          if (topic !== T('state')) return;
          try { var st = JSON.parse(payload.toString()); clearInterval(iv); res(st); } catch (e) { }
        });
        client.subscribe(T('state'), { qos: 1 }, function () {
          var hello = function () {
            if (!alive()) { clearInterval(iv); res(null); return; }
            var waited = (Date.now() - t0) / 1000;
            if (waited > 60) { clearInterval(iv); res(null); return; }
            client.publish(T('to-host'), JSON.stringify({ t: 'hello', id: myId }), { qos: 1 });
            status(waited < 5 ? 'Looking for game ' + code + '…' : 'Still looking for game ' + code + '… Ask the host to open the game on their screen.');
          };
          hello(); iv = setInterval(hello, 2000);
        });
      });
      if (!alive()) { if (M.token === token) leave(true); return; }
      if (!found) { leave(true); fail('No game found with code ' + code + '. Check the code, and make sure the host has the game open on their screen.'); return; }
      if (found.phase === 'closed') { leave(true); fail('That game has ended.'); return; }
      var mine = found.players.some(function (p) { return p.id === myId; });
      if (found.phase !== 'lobby' && !mine) { leave(true); fail('That game has already started. Ask the host to start a new one.'); return; }
      if (!mine && found.players.length >= MAXP) { leave(true); fail('That game is full.'); return; }
      client.removeAllListeners('message');
      client.on('message', function (topic, payload) {
        if (topic === T('state')) {
          try { apply(JSON.parse(payload.toString())); } catch (e) { }
        } else if (topic === T('hostgone')) banner('The host lost connection. Waiting for them to come back…');
      });
      client.subscribe(T('hostgone'), { qos: 1 });
      client.on('connect', function () { client.subscribe(T('state'), { qos: 1 }); client.subscribe(T('hostgone'), { qos: 1 }); toHost({ t: 'join', name: TR.settings.name }); });  // reconnects
      status('Found it! Joining…');
      apply(found);
      // keep asking until the host has added us (it may be paused for a moment)
      var tries = 0;
      (function ask() {
        if (M.token !== token || !M.joining) return;
        if (++tries > 15) { leave(true); fail("Couldn't join. The host may have left, or the game just started."); return; }
        toHost({ t: 'join', name: name });
        M.pendingJoin = setTimeout(ask, 3000);
      })();
    } catch (e) {
      fail('Something went wrong: ' + (e && e.message || e));
    }
  }
  function status(msg) { $('#joinErr').textContent = msg; }
  function fail(msg) { M.joining = false; M.token = null; $('#joinGo').disabled = false; $('#joinErr').textContent = msg; }

  // ---------- applying state (everyone, including the host) ----------
  function apply(s) {
    if (!s || s.phase === 'closed') {
      if (!M.isHost && M.client) { leave(true); TR.toast('The host ended the game'); TR.goHome(); }
      return;
    }
    if (M.state && !M.isHost && s.seq < M.state.seq) return;
    M.state = s;
    banner(null);
    var me = s.players.find(function (p) { return p.id === myId; });
    if (!me) return;
    if (M.joining) { M.joining = false; clearTimeout(M.pendingJoin); wake(true); $('#joinGo').disabled = false; $('#joinOverlay').hidden = true; history.replaceState(null, '', '?join=' + s.code); }

    if (s.phase === 'lobby') {
      if (M.view !== 'lobby') { TR.closeSheet(); resetGames(); M.applied = { round: 0 }; TR.show('mp'); M.view = 'lobby'; }
      renderLobby(); return;
    }
    if (s.phase === 'final') { if (M.view !== 'final') { M.view = 'final'; } renderStrip(); showFinal(); return; }

    // playing
    var rd = s.rd, game = rd.kind === 'numbers' ? TR.numbersMP : window.TRLetters.mp;
    if (M.applied.round !== s.round || M.applied.picker !== rd.picker) {
      M.applied = { round: s.round, picker: rd.picker, dealt: false, letters: 0, kind: rd.kind, done: false };
      M.sheetRound = 0;
      game.prepare(s.round, s.settings.rounds, s.settings.timer, rd.picker === myId, nameOf(rd.picker), totals()[myId] || 0);
      M.view = 'game';
      if (rd.picker === myId) TR.toast('Your turn to pick!');
    }
    if (rd.kind === 'numbers' && rd.nums && !M.applied.dealt) { M.applied.dealt = true; game.deal(rd.nums, rd.target); }
    if (rd.kind === 'letters' && rd.letters.length > M.applied.letters) {
      var add = rd.letters.slice(M.applied.letters), r0 = s.round;
      M.applied.letters = rd.letters.length;
      add.forEach(function (ch, i) { setTimeout(function () { if (M.applied.round === r0) game.letter(ch); }, i * 110); });
    }
    var res = s.results[s.round] || {};
    Object.keys(res).forEach(function (id) {
      var k = s.round + ':' + id;
      if (M.seen[k]) return;
      M.seen[k] = 1;
      if (id !== myId) { TR.toast('🔒 ' + nameOf(id) + ' locked in'); TR.tone(988, .08, 'triangle', .08); TR.tone(1319, .12, 'triangle', .08, .07); }
    });
    renderStrip();
    if (M.sheetRound === s.round) renderLive();
  }

  function resetGames() { TR.numbersMP.reset(); window.TRLetters.mp.reset(); }

  // ---------- lobby ----------
  function renderLobby() {
    var s = M.state;
    $('#mpCode').textContent = s.code;
    $('#mpRole').textContent = M.isHost ? 'You are host' : 'Joined';
    document.querySelectorAll('#mpSettings .segmented').forEach(function (seg) {
      var key = seg.dataset.key;
      seg.querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-checked', String(String(s.settings[key]) === b.dataset.v));
        b.disabled = !M.isHost;
      });
    });
    $('#mpSettings').classList.toggle('readonly', !M.isHost);
    $('#mpCount').textContent = '(' + s.players.length + '/' + MAXP + ')';
    $('#mpPlayers').innerHTML = s.players.map(function (p) {
      return '<div class="mp-player' + (p.online ? '' : ' off') + '"><span class="mp-av" style="--h:' + hue(p.id) + '">' + esc(p.name.charAt(0).toUpperCase()) + '</span>' +
        '<span class="mp-pname">' + esc(p.name) + (p.id === myId ? ' <i>(you)</i>' : '') + '</span>' +
        (p.id === s.host ? '<span class="mp-tag">HOST</span>' : '') + '</div>';
    }).join('') + (s.players.length < 2 ? '<div class="mp-player ghost">Waiting for friends to join…</div>' : '');
    $('#mpStart').hidden = !M.isHost;
    $('#mpStart').disabled = onlineCount() < 2;
    $('#mpWait').textContent = M.isHost ? (onlineCount() < 2 ? 'Share the code, then come straight back here. You\'re the referee, so keep this page open.' : 'Everyone in? Hit start!') : 'Waiting for ' + nameOf(s.host) + ' to start the game…';
  }
  function onlineCount() { return M.state.players.filter(function (p) { return p.online; }).length; }
  function hue(id) { var h = 0; for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360; return h; }
  function inviteUrl() { return location.origin + location.pathname + '?join=' + M.state.code; }

  // ---------- in-game strip ----------
  function renderStrip() {
    var s = M.state, on = s && s.phase !== 'lobby';
    ['#mpStripGame', '#mpStripLetters'].forEach(function (sel) {
      var el = $(sel); el.hidden = !on; if (!on) return;
      var res = s.results[s.round] || {}, tot = totals();
      el.innerHTML = s.players.map(function (p) {
        var st = !p.online ? 'off' : res[p.id] ? 'done' : (s.rd && s.rd.picker === p.id && !roundReady(s.rd)) ? 'pick' : 'think';
        var label = st === 'done' ? '🔒' : st === 'pick' ? '✋' : st === 'off' ? '✕' : '…';
        return '<span class="mp-chip ' + st + (p.id === myId ? ' me' : '') + '"><span class="mp-av" style="--h:' + hue(p.id) + '">' + esc(p.name.charAt(0).toUpperCase()) + '</span>' +
          '<span class="mp-cname">' + esc(p.name) + '</span><b>' + fmt(tot[p.id] || 0) + '</b><span class="mp-st">' + label + '</span></span>';
      }).join('');
    });
  }

  // ---------- scoring ----------
  function rank(kind, rec) { return kind === 'numbers' ? rec.dist : -rec.len; }
  function roundWinners(r) {
    var s = M.state, res = s.results[r] || {}, ids = Object.keys(res);
    if (!ids.length) return [];
    var kind = res[ids[0]].kind, best = Math.min.apply(null, ids.map(function (id) { return rank(kind, res[id]); }));
    if (kind === 'letters' && best === 0) return [];
    return ids.filter(function (id) { return rank(kind, res[id]) === best; });
  }
  function totals() {
    var s = M.state, t = {}, w = {};
    if (!s) return t;
    Object.keys(s.results).forEach(function (r) {
      var res = s.results[r];
      Object.keys(res).forEach(function (id) { t[id] = (t[id] || 0) + (res[id].points || 0); });
    });
    return t;
  }
  function wins() {
    var s = M.state, w = {};
    Object.keys(s.results).forEach(function (r) {
      var done = +r < s.round || s.phase === 'final' || allIn(+r);
      if (done) roundWinners(+r).forEach(function (id) { w[id] = (w[id] || 0) + 1; });
    });
    return w;
  }
  // closest answer wins each round; most rounds won wins the game, points break ties
  function standings(tot, w) {
    return M.state.players.slice().sort(function (a, b) { return (w[b.id] || 0) - (w[a.id] || 0) || (tot[b.id] || 0) - (tot[a.id] || 0); });
  }
  function allIn(r) {
    var s = M.state, res = s.results[r] || {};
    return s.players.every(function (p) { return !p.online || res[p.id]; });
  }

  // ---------- end of my round ----------
  function roundDone(kind, rec, solP, delay) {
    var r = M.state.round;
    var slim = kind === 'numbers'
      ? { kind: kind, best: rec.best, dist: rec.dist, points: rec.points, time: Math.round(rec.time), mine: rec.mine }
      : { kind: kind, word: rec.word, len: rec.len, maxLen: rec.maxLen, points: rec.points, time: Math.round(rec.time) };
    toHost({ t: 'result', round: r, rec: slim });
    Promise.resolve(solP).then(function (sol) {
      setTimeout(function () {
        if (!M.state || M.state.round !== r || M.state.phase !== 'playing') return;
        M.sheetRound = r; M.sol = sol; M.solKind = kind;
        openResults();
      }, delay || 500);
    });
  }

  function openResults() {
    var s = M.state, rd = s.rd;
    var sub = rd.kind === 'numbers' ? 'Target <b>' + rd.target + '</b> from ' + rd.nums.join(' · ') : 'Letters <b>' + rd.letters.join(' ') + '</b>';
    var best = '';
    if (rd.kind === 'numbers' && M.sol) {
      best = '<div class="method"><h3>' + (M.sol.diff === 0 ? 'One way to hit it' : 'Best possible: ' + M.sol.value) + '</h3><ol>' +
        M.sol.steps.map(function (st, i) { return '<li style="animation-delay:' + (i * 120) + 'ms">' + st.a + ' ' + st.op + ' ' + st.b + ' = <b>' + st.r + '</b></li>'; }).join('') + '</ol></div>';
    } else if (rd.kind === 'letters' && M.sol && M.sol.length) {
      var top = M.sol[0].length;
      best = '<div class="method"><h3>Longest possible: ' + top + ' letters</h3><div class="word-chips">' +
        M.sol.filter(function (w) { return w.length === top; }).slice(0, 6).map(function (w, i) { return '<span class="wchip" style="animation-delay:' + (i * 80) + 'ms">' + w.toUpperCase() + '</span>'; }).join('') + '</div></div>';
    }
    TR.openSheet('<div class="res-head"><div class="res-emoji">⚔️</div><h2 class="res-title" id="sheetTitle">Round ' + s.round + ' of ' + s.settings.rounds + '</h2>' +
      '<p class="res-sub">' + sub + '</p></div>' +
      '<div class="mp-results" id="mpRound"></div>' + best +
      '<h3 class="cards-sub">Standings</h3><div class="summary" id="mpStand"></div>' +
      '<div class="sheet-actions" id="mpActs"></div>');
    renderLive(true);
  }

  function renderLive(first) {
    var s = M.state, box = $('#mpRound'); if (!box) return;
    var res = s.results[s.round] || {}, kind = s.rd.kind, done = allIn(s.round);
    var winners = done ? roundWinners(s.round) : [];
    var order = s.players.slice().sort(function (a, b) {
      var ra = res[a.id], rb = res[b.id];
      if (ra && rb) return rank(kind, ra) - rank(kind, rb) || ra.time - rb.time;
      return ra ? -1 : rb ? 1 : 0;
    });
    var status = done ? (winners.length > 1 ? "🤝 It's a tie!" : winners.length ? '👑 ' + esc(nameOf(winners[0])) + (winners[0] === myId ? ' (you!)' : '') + ' wins the round' : 'Nobody scored this round')
      : 'Waiting for ' + s.players.filter(function (p) { return p.online && !res[p.id]; }).map(function (p) { return esc(p.name); }).join(', ') + '…';
    box.innerHTML = '<p class="mp-status' + (done ? ' done' : '') + '">' + status + '</p>' + order.map(function (p) {
      var r = res[p.id], win = winners.indexOf(p.id) >= 0;
      var ans = !r ? (p.online ? '<span class="thinking">still playing<i>.</i><i>.</i><i>.</i></span>' : '<span class="thinking">left</span>')
        : kind === 'numbers' ? '<b>' + r.best + '</b> <span class="mp-off">' + (r.dist === 0 ? 'exact!' : r.dist + ' away') + '</span>'
        : (r.word ? '<b>' + esc(r.word) + '</b> <span class="mp-off">' + r.len + ' letters</span>' : '<span class="mp-off">no word</span>');
      return '<div class="mp-row' + (p.id === myId ? ' me' : '') + (win ? ' win' : '') + (r ? '' : ' wait') + '">' +
        '<span class="mp-av" style="--h:' + hue(p.id) + '">' + (win ? '👑' : esc(p.name.charAt(0).toUpperCase())) + '</span>' +
        '<span class="mp-who">' + esc(p.name) + (r ? '<small>' + TR.fmtTime(r.time) + '</small>' : '') + '</span>' +
        '<span class="mp-ans">' + ans + '</span><span class="mp-pts">' + (r ? '+' + fmt(r.points) : '') + '</span></div>';
    }).join('');
    if (done && !M.seen['win' + s.round]) {
      M.seen['win' + s.round] = 1;
      if (winners.indexOf(myId) >= 0 && winners.length === 1) { TR.sfx.win(); }
    }
    var tot = totals(), w = wins();
    $('#mpStand').innerHTML = standings(tot, w).map(function (p, i) {
      return '<div' + (p.id === myId ? ' class="me"' : '') + '><span>' + (i + 1) + '. <b>' + esc(p.name) + '</b> · ' + (w[p.id] || 0) + ' 👑</span><span class="pts">' + fmt(tot[p.id] || 0) + ' pts</span></div>';
    }).join('');
    var last = s.round >= s.settings.rounds, waiting = s.players.filter(function (p) { return p.online && !res[p.id]; }).length;
    $('#mpActs').innerHTML = M.isHost
      ? '<button class="btn" data-act="M-leave">End game</button><button class="btn ' + (last ? 'violet' : 'primary') + '" data-act="M-next">' + (last ? 'Final results' : 'Next round →') + (waiting ? ' (' + waiting + ' still playing)' : '') + '</button>'
      : '<button class="btn" data-act="M-leave">Leave</button><button class="btn" disabled>Waiting for ' + esc(nameOf(s.host)) + '…</button>';
  }

  function showFinal() {
    var s = M.state, tot = totals(), w = wins();
    var order = standings(tot, w);
    var lead = order[0], champs = order.filter(function (p) { return (w[p.id] || 0) === (w[lead.id] || 0) && (tot[p.id] || 0) === (tot[lead.id] || 0); });
    var iWon = champs.some(function (p) { return p.id === myId; });
    var medals = ['🥇', '🥈', '🥉'];
    var html = '<div class="res-head"><div class="res-emoji">🏆</div><h2 class="res-title" id="sheetTitle">' +
      (champs.length > 1 ? "It's a draw!" : esc(champs[0].name) + ' wins!') + '</h2>' +
      '<p class="res-sub">' + s.settings.rounds + ' rounds · ' + (s.settings.game === 'mix' ? 'numbers & letters' : s.settings.game) + '</p></div>' +
      '<div class="summary podium">' + order.map(function (p, i) {
        return '<div' + (p.id === myId ? ' class="me"' : '') + '><span>' + (medals[i] || (i + 1) + '.') + ' <b>' + esc(p.name) + '</b> · ' + (w[p.id] || 0) + ' round' + (w[p.id] === 1 ? '' : 's') + ' won</span><span class="pts">' + fmt(tot[p.id] || 0) + ' pts</span></div>';
      }).join('') + '</div>' +
      '<div class="sheet-actions">' + (M.isHost
        ? '<button class="btn" data-act="M-leave">End game</button><button class="btn primary" data-act="M-again">Play again</button>'
        : '<button class="btn" data-act="M-leave">Leave</button><button class="btn" disabled>Waiting for ' + esc(nameOf(s.host)) + '…</button>') + '</div>';
    resetGames();
    TR.openSheet(html);
    if (iWon && !M.seen.final) { M.seen.final = 1; TR.confetti(); TR.sfx.win(); }
  }

  // ---------- staying connected on phones ----------
  var lock = null;
  function wake(on) {
    try {
      if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(function (l) { lock = l; }, function () { });
      if (!on && lock) { lock.release(); lock = null; }
    } catch (e) { }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !M.client) return;
    wake(true);
    if (!M.client.connected) { try { M.client.reconnect(); } catch (e) { } }
    if (M.isHost) publishState();
    else if (M.state && !M.joining) toHost({ t: 'join', name: TR.settings.name });
  });

  // ---------- leaving ----------
  function leave(quiet) {
    if (M.client) {
      try {
        if (M.isHost) publish(T('state'), { phase: 'closed' }, false);
        else publish(T('to-host'), { t: 'bye', id: myId }, false);
      } catch (e) { }
      var c = M.client; setTimeout(function () { c.end(true); }, 300);
    }
    clearTimeout(M.pendingJoin); clearInterval(M.beat); wake(false);
    M = fresh();
    banner(null); renderStrip();
    if (!quiet) history.replaceState(null, '', location.pathname);
  }
  function confirmLeave() {
    if (!confirm(M.isHost ? 'End the game for everyone?' : 'Leave this game?')) return;
    leave(); TR.closeSheet(); resetGames(); TR.goHome();
  }
  function banner(msg) { var b = $('#mpBanner'); b.hidden = !msg; if (msg) b.textContent = msg; }

  function action(a) {
    if (a === 'next') { TR.closeSheet(); nextRound(); }
    else if (a === 'again') { TR.closeSheet(); backToLobby(); }
    else if (a === 'leave') confirmLeave();
  }

  // ---------- events ----------
  $('#mpName').value = TR.settings.name || '';
  $('#mpName').addEventListener('change', function () { saveName(this.value.trim().slice(0, 14)); });
  $('#hostCard').addEventListener('click', host);
  $('#joinCard').addEventListener('click', function () { openJoin(''); });
  $('#joinGo').addEventListener('click', join);
  $('#joinCode').addEventListener('input', function () { this.value = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); });
  $('#joinCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') join(); });
  $('#mpSettings').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    setSetting(b.closest('.segmented').dataset.key, b.dataset.v);
  });
  $('#mpStart').addEventListener('click', startGame);
  $('#mpBack').addEventListener('click', confirmLeave);
  $('#mpCopy').addEventListener('click', function () {
    if (navigator.clipboard) navigator.clipboard.writeText(inviteUrl()).then(function () { TR.toast('Link copied!'); }, function () { TR.toast(inviteUrl()); });
    else TR.toast(inviteUrl());
  });
  $('#mpShare').addEventListener('click', function () {
    var text = 'Play Target Rush with me! Code ' + M.state.code;
    if (navigator.share) navigator.share({ title: 'Target Rush', text: text, url: inviteUrl() }).catch(function () { });
    else if (navigator.clipboard) navigator.clipboard.writeText(text + ' ' + inviteUrl()).then(function () { TR.toast('Invite copied!'); });
  });
  window.addEventListener('pagehide', function () { if (M.client && !M.isHost) publish(T('to-host'), { t: 'bye', id: myId }, false); });

  window.TRMP = {
    pick: function (data) { data.t = 'pick'; data.round = M.state.round; toHost(data); },
    roundDone: roundDone, action: action, confirmLeave: confirmLeave,
    active: function () { return !!M.client; },
    _state: function () { return M; }
  };

  // invite links: ?join=CODE
  var q = new URLSearchParams(location.search).get('join');
  if (q) { TR.settings.tab = 'friends'; TR.renderHome(); setTimeout(function () { $('#helpOverlay').hidden = true; openJoin(q); }, 700); }
})();
