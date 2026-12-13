/* Target Rush: game logic */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var LAUNCH = Date.UTC(2026, 11, 13);
  var BIGS = [25, 50, 75, 100];
  var ROUNDS = 5;
  var MAXPTS = 5000;   // per round, GeoGuessr-style
  var DECAY = 15;      // points fall smoothly with distance: 5000·e^(−d/15)

  // ---------- storage ----------
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('tr.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('tr.' + k, JSON.stringify(v)); } catch (e) { } }
  };
  var settings = Object.assign({ timer: 30, sound: true }, store.get('settings', {}));
  var stats = Object.assign({ games: 0, rounds: 0, exact: 0, within5: 0, within10: 0, miss: 0, bestGame: 0, points: 0 }, store.get('stats', {}));
  var daily = store.get('daily', {});
  if (!stats.v2) { stats.v2 = true; stats.bestGame = 0; stats.points = 0; stats.scored = 0; }  // old 10-point scale
  function saveAll() { store.set('settings', settings); store.set('stats', stats); store.set('daily', daily); }

  // ---------- solver (worker with fallback) ----------
  var worker = null, reqId = 0, pending = {};
  function solveAsync(nums, target) {
    return new Promise(function (resolve) {
      if (worker === null) {
        try {
          worker = new Worker('solver.js');
          worker.onmessage = function (e) { var p = pending[e.data.id]; if (p) { delete pending[e.data.id]; p(e.data.result); } };
          worker.onerror = function () { worker = false; Object.keys(pending).forEach(function (id) { var p = pending[id]; delete pending[id]; p(null); }); };
        } catch (err) { worker = false; }
      }
      if (worker) { var id = ++reqId; pending[id] = function (r) { resolve(r || window.TRSolver.solve(nums, target)); }; worker.postMessage({ id: id, nums: nums, target: target }); }
      else setTimeout(function () { resolve(window.TRSolver.solve(nums, target)); }, 0);
    });
  }

  // ---------- random ----------
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function shuffle(arr, rng) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; }
  function deal(big, rng) {
    var pool = []; for (var n = 1; n <= 10; n++) pool.push(n, n);
    return shuffle(BIGS.slice(), rng).slice(0, big).sort(function (a, b) { return b - a; })
      .concat(shuffle(pool, rng).slice(0, 6 - big));
  }
  function randTarget(rng) { return 101 + Math.floor(rng() * 899); }

  function todayIndex() { var d = new Date(); return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - LAUNCH) / 864e5) + 1; }
  var dailyCache = {};
  function dailyPuzzle(day) {
    if (dailyCache[day]) return dailyCache[day];
    var rng = mulberry32((day * 2654435761) ^ 0x5eed1e);
    var r = rng(), big = r < .08 ? 0 : r < .4 ? 1 : r < .78 ? 2 : r < .94 ? 3 : 4;
    var nums = deal(big, rng);
    var p = (async function () {
      var target, sol;
      for (var i = 0; i < 25; i++) {
        target = randTarget(rng);
        sol = await solveAsync(nums, target);
        if (sol.diff === 0) break;
      }
      return { day: day, nums: nums, big: big, target: target, solution: sol };
    })();
    dailyCache[day] = p;
    return p;
  }

  // ---------- sound ----------
  var ac = null;
  function audio() {
    if (!settings.sound) return null;
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(freq, dur, type, vol, when, slideTo) {
    var c = audio(); if (!c) return;
    var t = c.currentTime + (when || 0), o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || .1, t + .012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + .03);
  }
  var sfx = {
    tap: function () { tone(560, .06, 'triangle', .09); },
    op: function () { tone(760, .05, 'triangle', .08); },
    combine: function () { tone(440, .09, 'sine', .13); tone(660, .12, 'sine', .13, .06); },
    error: function () { tone(190, .2, 'sawtooth', .05, 0, 110); buzz(60); },
    flip: function (i) { tone(320 + i * 70, .07, 'triangle', .08); },
    roll: function () { tone(900 + Math.random() * 400, .025, 'square', .025); },
    land: function () { tone(220, .25, 'sine', .16, 0, 440); },
    tick: function (hi) { tone(hi ? 1400 : 1100, .035, 'square', .04); },
    win: function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { tone(f, .28, 'triangle', .13, i * .085); }); buzz([30, 40, 60]); },
    near: function () { tone(523, .2, 'triangle', .12); tone(659, .3, 'triangle', .12, .12); },
    miss: function () { tone(392, .22, 'sine', .1); tone(294, .35, 'sine', .1, .18); },
    end: function () { tone(660, .12, 'square', .05); tone(440, .3, 'square', .05, .12); }
  };
  function buzz(p) { if (settings.sound && navigator.vibrate) try { navigator.vibrate(p); } catch (e) { } }

  // ---------- UI helpers ----------
  var toastTimer;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2000);
  }
  function show(id) {
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.toggle('active', s.id === id); });
    window.scrollTo(0, 0);
  }
  function fmtTime(ms) { var s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function points(dist) { return Math.round(MAXPTS * Math.exp(-dist / DECAY)); }
  function fmt(n) { return Number(n).toLocaleString('en-GB'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function stepHtml(s) { return s.a + ' ' + s.op + ' ' + s.b + ' = <b>' + s.r + '</b>'; }

  // ---------- game state ----------
  var G = {
    mode: null, round: 0, score: 0, history: [], tiles: [], steps: [], undo: [],
    selected: null, op: null, target: 0, best: null, solution: null, solP: null,
    phase: 'idle', start: 0, deadline: 0, raf: 0, lastSec: -1, nextId: 1, day: 0, timer: 30, elapsed: 0
  };
  var CIRC = 2 * Math.PI * 100;

  function newTile(value, kind, recipe) { return { id: G.nextId++, value: value, kind: kind, recipe: recipe || null }; }

  // ----- start modes -----
  function startQuick() {
    G.mode = 'quick'; G.round = 0; G.score = 0; G.history = []; G.timer = settings.timer;
    show('game'); nextRound();
  }

  async function startDaily() {
    var day = todayIndex();
    if (daily[day]) { showDailyDone(daily[day]); return; }
    G.mode = 'daily'; G.round = 1; G.score = 0; G.history = []; G.day = day; G.timer = settings.timer;
    show('game'); prepBoard();
    $('#roundChip').textContent = 'Daily #' + day;
    $('#picker').hidden = true; $('#ready').hidden = false;
    $('#readyTitle').textContent = 'Daily Target #' + day;
    $('#readySub').textContent = 'Shuffling…';
    $('#readyBtn').disabled = true;
    var pz = await dailyPuzzle(day);
    if (G.mode !== 'daily' || G.phase !== 'pick') return;
    $('#readySub').textContent = pz.big + ' big number' + (pz.big === 1 ? '' : 's') + ' · ' + (G.timer ? G.timer + ' seconds' : 'no clock') + ' · one go only';
    $('#readyBtn').disabled = false;
    $('#readyBtn').onclick = function () {
      $('#ready').hidden = true;
      G.solution = pz.solution; G.solP = Promise.resolve(pz.solution);
      dealOut(pz.nums, pz.target);
    };
  }

  function prepBoard() {
    cancelAnimationFrame(G.raf);
    G.phase = 'pick'; G.tiles = []; G.steps = []; G.undo = []; G.selected = null; G.op = null; G.best = null; G.solution = null; G.solP = null;
    $('#game').classList.add('picking'); $('#game').classList.remove('locked');
    var t = $('#targetNum'); t.textContent = '???'; t.className = 'target rolling';
    setRing(1); $('#targetWrap').className = 'target-wrap stage-ok';
    $('#clock').textContent = G.timer ? G.timer + 's' : 'Relaxed';
    $('#closest').innerHTML = '&nbsp;';
    $('#scoreVal').textContent = fmt(G.score);
    $('#scoreChip').style.visibility = G.mode === 'daily' ? 'hidden' : '';
    var html = ''; for (var i = 0; i < 6; i++) html += '<div class="tile back"></div>';
    $('#tiles').innerHTML = html;
    $('#steps').innerHTML = '';
    $('#readyBtn').hidden = false;
  }

  function nextRound() {
    G.round++;
    prepBoard();
    $('#roundChip').textContent = 'Round ' + G.round + ' / ' + ROUNDS;
    $('#ready').hidden = true; $('#picker').hidden = false;
  }

  function pickBig(n) {
    if (G.phase !== 'pick') return;
    $('#picker').hidden = true;
    var nums = deal(n, Math.random), target = randTarget(Math.random);
    if (G.mode === 'mp') { window.TRMP.pick({ nums: nums, target: target }); return; }
    G.solP = solveAsync(nums, target).then(function (s) { G.solution = s; return s; });
    dealOut(nums, target);
  }

  function dealOut(nums, target) {
    G.phase = 'deal';
    G.tiles = nums.map(function (v) { return newTile(v, BIGS.indexOf(v) >= 0 ? 'big' : 'small'); });
    G.target = target;
    var box = $('#tiles'); box.innerHTML = '';
    G.tiles.forEach(function (t, i) {
      var el = tileEl(t); el.classList.add('flip'); el.style.animationDelay = (i * 110) + 'ms';
      box.appendChild(el);
      setTimeout(function () { sfx.flip(i); }, i * 110);
    });
    setTimeout(rollTarget, 6 * 110 + 350);
  }

  function rollTarget() {
    var el = $('#targetNum'), n = 0;
    var iv = setInterval(function () {
      el.textContent = 101 + Math.floor(Math.random() * 899); sfx.roll();
      if (++n >= 18) {
        clearInterval(iv);
        el.textContent = G.target; el.className = 'target landed'; sfx.land();
        setTimeout(beginPlay, 250);
      }
    }, 55);
  }

  function beginPlay() {
    G.phase = 'play';
    $('#game').classList.remove('picking');
    G.best = null; G.tiles.forEach(considerBest);
    G.start = performance.now(); G.deadline = G.start + G.timer * 1000; G.lastSec = -1;
    render();
    G.raf = requestAnimationFrame(tick);
  }

  function setRing(frac) { $('#ringFill').style.strokeDashoffset = (CIRC * (1 - frac)).toFixed(2); }

  function tick() {
    if (G.phase !== 'play') return;
    var now = performance.now();
    if (G.timer) {
      var left = Math.max(0, G.deadline - now), frac = left / (G.timer * 1000);
      setRing(frac);
      var sec = Math.ceil(left / 1000);
      $('#clock').textContent = sec + 's';
      $('#targetWrap').className = 'target-wrap ' + (frac > .5 ? 'stage-ok' : frac > .2 ? 'stage-warn' : 'stage-danger');
      if (sec !== G.lastSec) { if (sec <= 5 && sec > 0) sfx.tick(sec <= 3); G.lastSec = sec; }
      if (left <= 0) { sfx.end(); endRound('time'); return; }
    } else {
      $('#clock').textContent = fmtTime(now - G.start);
    }
    G.raf = requestAnimationFrame(tick);
  }

  // ----- board -----
  function tileEl(t) {
    var el = document.createElement('button');
    el.className = 'tile ' + t.kind + (String(t.value).length > 4 ? ' long' : '');
    el.dataset.id = t.id;
    el.textContent = t.value;
    el.setAttribute('aria-label', 'Number ' + t.value);
    return el;
  }

  function render(popId) {
    var box = $('#tiles'); box.innerHTML = '';
    G.tiles.forEach(function (t) {
      var el = tileEl(t);
      if (t.id === G.selected) el.classList.add('selected');
      if (t.value === G.target && G.phase !== 'play') el.classList.add('hit');
      if (t.id === popId) el.classList.add('pop');
      if (t.recipe) { var sub = document.createElement('span'); sub.className = 'tile-sub'; sub.textContent = t.recipe.a.value + ' ' + t.recipe.op + ' ' + t.recipe.b.value; el.appendChild(sub); }
      box.appendChild(el);
    });
    document.querySelectorAll('#ops button').forEach(function (b) { b.classList.toggle('active', b.dataset.op === G.op); });
    $('#ops').classList.toggle('dim', G.selected === null);
    $('#steps').innerHTML = G.steps.map(function (t) { return '<li>' + stepHtml({ a: t.recipe.a.value, op: t.recipe.op, b: t.recipe.b.value, r: t.value }) + '</li>'; }).join('');
    $('#undoBtn').disabled = !G.undo.length; $('#resetBtn').disabled = !G.undo.length;
    renderClosest();
  }

  function considerBest(t) {
    var d = Math.abs(t.value - G.target);
    if (!G.best || d < G.best.dist) G.best = { tile: t, dist: d };
  }

  function renderClosest() {
    if (!G.best) return;
    var d = G.best.dist, cls = d === 0 ? 'near' : d <= 5 ? 'near' : d <= 10 ? 'mid' : '';
    $('#closest').innerHTML = d === 0 ? '🎯 <b>Bang on!</b>' :
      'Closest: <b>' + G.best.tile.value + '</b><span class="off ' + cls + '">' + d + ' away</span>';
  }

  function tapTile(id) {
    if (G.phase !== 'play') return;
    var t = G.tiles.find(function (x) { return x.id === id; }); if (!t) return;
    if (G.selected === null) { G.selected = id; sfx.tap(); }
    else if (G.selected === id) { G.selected = null; G.op = null; sfx.tap(); }
    else if (!G.op) { G.selected = id; sfx.tap(); }
    else { combine(G.tiles.find(function (x) { return x.id === G.selected; }), G.op, t); return; }
    render();
  }

  function tapOp(op) {
    if (G.phase !== 'play') return;
    if (G.selected === null) { toast('Pick a number first'); sfx.error(); return; }
    G.op = G.op === op ? null : op; sfx.op(); render();
  }

  function combine(A, op, B) {
    var a = A.value, b = B.value, r, first = A, second = B;
    if (op === '+') r = a + b;
    else if (op === '×') r = a * b;
    else if (op === '−') {
      if (a === b) return reject(B, 'That makes zero. Answers must be positive.');
      if (a < b) { first = B; second = A; }
      r = Math.abs(a - b);
    } else {
      if (a % b === 0) r = a / b;
      else if (b % a === 0) { r = b / a; first = B; second = A; }
      else return reject(B, a + ' ÷ ' + b + " isn't a whole number");
    }
    G.undo.push({ tiles: G.tiles.slice(), steps: G.steps.slice(), selected: G.selected });
    var nt = newTile(r, 'made', { a: first, op: op, b: second });
    var iB = G.tiles.indexOf(B);
    G.tiles[iB] = nt;
    G.tiles.splice(G.tiles.indexOf(A), 1);
    G.steps.push(nt);
    G.selected = nt.id; G.op = null;
    considerBest(nt);
    sfx.combine();
    if (r === G.target) { G.selected = null; endRound('exact', nt.id); return; }
    render(nt.id);
  }

  function reject(t, msg) {
    toast(msg); sfx.error();
    var el = document.querySelector('.tile[data-id="' + t.id + '"]');
    if (el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
    G.op = null; render();
  }

  function undo() {
    if (G.phase !== 'play' || !G.undo.length) return;
    var s = G.undo.pop(); G.tiles = s.tiles; G.steps = s.steps; G.selected = null; G.op = null;
    sfx.tap(); render();
  }
  function reset() {
    if (G.phase !== 'play' || !G.undo.length) return;
    var s = G.undo[0]; G.undo = []; G.tiles = s.tiles; G.steps = s.steps; G.selected = null; G.op = null;
    sfx.tap(); render();
  }

  function chainOf(tile) {
    var out = [];
    (function walk(t) { if (!t.recipe) return; walk(t.recipe.a); walk(t.recipe.b); out.push({ a: t.recipe.a.value, op: t.recipe.op, b: t.recipe.b.value, r: t.value }); })(tile);
    return out;
  }

  // ----- end of round -----
  async function endRound(reason, hitId) {
    if (G.phase !== 'play') return;
    G.phase = 'over'; cancelAnimationFrame(G.raf);
    G.elapsed = performance.now() - G.start;
    $('#game').classList.add('locked');
    render(hitId);
    var dist = G.best.dist, pts = points(dist);
    var rec = { target: G.target, best: G.best.tile.value, dist: dist, points: pts, time: G.elapsed, mine: chainOf(G.best.tile) };
    if (G.mode === 'mp') {
      if (dist === 0) { sfx.win(); confetti(); } else if (pts) sfx.near(); else sfx.miss();
      window.TRMP.roundDone('numbers', rec, G.solP, dist === 0 ? 900 : 500);
      return;
    }
    G.history.push(rec); G.score += pts;
    stats.rounds++; stats.points += pts; stats.scored = (stats.scored || 0) + 1;
    if (dist === 0) stats.exact++; else if (dist <= 5) stats.within5++; else if (dist <= 10) stats.within10++; else stats.miss++;

    if (dist === 0) { sfx.win(); confetti(); }
    else if (pts) sfx.near(); else sfx.miss();
    if (pts && G.mode === 'quick') { var sc = $('#scoreChip'); countUp($('#scoreVal'), G.score - pts, G.score, 900); sc.classList.remove('bump'); void sc.offsetWidth; sc.classList.add('bump'); }

    if (G.mode === 'daily') {
      rec.day = G.day; daily[G.day] = rec; stats.games++;
    }
    var gameOver = G.mode === 'daily' || G.round >= ROUNDS;
    var newBest = false;
    if (G.mode === 'quick' && gameOver) { stats.games++; if (G.score > stats.bestGame) { newBest = stats.bestGame > 0 || G.score > 0; stats.bestGame = G.score; } }
    saveAll();

    var sol = await G.solP;
    setTimeout(function () { showRoundSheet(rec, sol, gameOver, newBest); }, dist === 0 ? 900 : 500);
  }

  function verdict(dist, reason) {
    if (dist === 0) return { e: '🎯', t: 'Bang on!' };
    if (dist <= 5) return { e: '🔥', t: 'So close!' };
    if (dist <= 10) return { e: '👏', t: 'Not bad!' };
    return { e: reason === 'time' ? '⏰' : '😬', t: reason === 'time' ? "Time's up!" : 'Off target' };
  }

  function methodHtml(title, steps, empty, delay0) {
    var lis = steps.map(function (s, i) { return '<li style="animation-delay:' + ((delay0 || 0) + i * 160) + 'ms">' + stepHtml(s) + '</li>'; }).join('');
    return '<div class="method"><h3>' + title + '</h3>' + (steps.length ? '<ol>' + lis + '</ol>' : '<p class="none">' + empty + '</p>') + '</div>';
  }

  function showRoundSheet(rec, sol, gameOver, newBest) {
    var v = verdict(rec.dist, rec.dist === 0 ? 'exact' : (G.timer && rec.time >= G.timer * 1000 - 50 ? 'time' : 'lock'));
    var sub = rec.dist === 0 ? 'Solved in ' + fmtTime(rec.time) : rec.best + ' is ' + rec.dist + ' away from ' + rec.target;
    var html = '<div class="res-head"><div class="res-emoji">' + v.e + '</div><h2 class="res-title" id="sheetTitle">' + v.t + '</h2>' +
      '<p class="res-sub">' + sub + '</p>' + scoreMeter(rec.points) + '</div>' +
      '<div class="res-cmp"><div><span>TARGET</span><b>' + rec.target + '</b></div><div><span>YOURS</span><b>' + rec.best + '</b></div></div>';
    html += methodHtml('Your working', rec.mine, 'You kept one of the starting numbers.', 0);
    if (rec.dist !== 0 && sol) {
      var title = sol.diff === 0 ? 'It could be done like this' : 'Nobody can hit it. Best possible: ' + sol.value;
      html += methodHtml(title, sol.steps, 'Best possible is a starting number.', rec.mine.length * 160 + 200);
    } else if (rec.dist === 0 && sol && sol.steps.length < rec.mine.length) {
      html += methodHtml('Shortest way (' + sol.steps.length + ' steps)', sol.steps, '', rec.mine.length * 160 + 200);
    }
    html += '<div class="sheet-actions">';
    if (G.mode === 'daily') html += '<button class="btn" data-act="home">Home</button><button class="btn primary" data-act="share">Share result</button>';
    else if (!gameOver) html += '<button class="btn" data-act="quit">Quit</button><button class="btn primary" data-act="next">Next round →</button>';
    else html += '<button class="btn violet" data-act="final" style="grid-column:1/-1">See final score</button>';
    html += '</div>';
    if (G.mode === 'daily') html += '<p class="next-daily" data-next></p>';
    G._newBest = newBest;
    openSheet(html);
  }

  function showFinal() {
    var max = ROUNDS * MAXPTS;
    var rows = G.history.map(function (h, i) {
      return '<div><span>Round ' + (i + 1) + ' · target <b>' + h.target + '</b> · you ' + h.best + '</span><span class="pts' + (h.points ? '' : ' zero') + '">+' + fmt(h.points) + '</span></div>';
    }).join('');
    var exact = G.history.filter(function (h) { return h.dist === 0; }).length;
    var line = G.score >= 22500 ? 'Maths machine!' : G.score >= 17500 ? 'Seriously sharp.' : G.score >= 12500 ? 'Solid game.' : G.score >= 7500 ? 'Warming up…' : 'Tough numbers. Go again?';
    var html = '<div class="res-head"><div class="res-emoji">🏁</div><h2 class="res-title" id="sheetTitle">' + line + '</h2>' +
      '<div class="big-score" data-count="' + G.score + '">0</div><div class="big-max">out of ' + fmt(max) + '</div>' +
      '<p class="res-sub">' + exact + ' of ' + ROUNDS + ' exact · best ever ' + fmt(stats.bestGame) + '</p>' +
      (G._newBest ? '<span class="new-best">NEW PERSONAL BEST</span>' : '') + '</div>' +
      '<div class="summary">' + rows + '</div>' +
      '<div class="sheet-actions"><button class="btn" data-act="home">Home</button><button class="btn primary" data-act="again">Play again</button></div>';
    if (G._newBest) confetti();
    openSheet(html);
  }

  function showDailyDone(rec) {
    var v = verdict(rec.dist, 'lock');
    var html = '<div class="res-head"><div class="res-emoji">' + v.e + '</div><h2 class="res-title" id="sheetTitle">Daily #' + rec.day + ' done</h2>' +
      '<p class="res-sub">' + (rec.dist === 0 ? 'You hit ' + rec.target + ' in ' + fmtTime(rec.time) : 'You got ' + rec.best + ', ' + rec.dist + ' away from ' + rec.target) + '</p>' +
      scoreMeter(points(rec.dist)) + '</div>' +
      methodHtml('Your working', rec.mine || [], 'You kept one of the starting numbers.', 0) +
      '<div class="sheet-actions"><button class="btn" data-act="close">Close</button><button class="btn primary" data-act="share">Share result</button></div>' +
      '<p class="next-daily" data-next></p>';
    G.mode = 'dailyview'; G.dailyRec = rec;
    openSheet(html);
  }

  function scoreMeter(pts) {
    var pct = (pts / MAXPTS * 100).toFixed(1);
    var tier = pts >= 3500 ? 'hi' : pts >= 1500 ? 'mid' : 'lo';
    return '<div class="meter ' + tier + '"><div class="meter-num"><b data-count="' + pts + '">0</b><span> / ' + fmt(MAXPTS) + ' pts</span></div>' +
      '<div class="meter-track"><div class="meter-fill" data-w="' + pct + '"></div></div></div>';
  }
  function countUp(el, from, to, ms, ticks) {
    var t0 = performance.now(), lastStep = -1;
    (function f(now) {
      var k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e));
      var step = Math.floor(k * 12);
      if (ticks && step !== lastStep && k < 1 && to > 0) { lastStep = step; tone(600 + e * 700, .025, 'triangle', .035); }
      if (k < 1) requestAnimationFrame(f);
    })(t0);
  }

  var nextTimer;
  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheetOverlay').hidden = false;
    clearInterval(nextTimer);
    var nd = document.querySelector('[data-next]');
    if (nd) { var upd = function () { nd.textContent = 'New daily puzzles in ' + untilMidnight(); }; upd(); nextTimer = setInterval(upd, 1000); }
    document.querySelectorAll('#sheetBody [data-count]').forEach(function (el) { countUp(el, 0, +el.dataset.count, 1100, true); });
    document.querySelectorAll('#sheetBody .meter-fill').forEach(function (el) { requestAnimationFrame(function () { requestAnimationFrame(function () { el.style.width = el.dataset.w + '%'; }); }); });
    var first = $('#sheetBody .btn.primary, #sheetBody .btn.violet'); if (first) setTimeout(function () { first.focus({ preventScroll: true }); }, 400);
  }
  function closeSheet() { $('#sheetOverlay').hidden = true; clearInterval(nextTimer); }
  function untilMidnight() {
    var n = new Date(), m = new Date(n); m.setHours(24, 0, 0, 0);
    var s = Math.floor((m - n) / 1000);
    return Math.floor(s / 3600) + 'h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + 'm ' + String(s % 60).padStart(2, '0') + 's';
  }

  function sheetAction(act) {
    if (act === 'next') { closeSheet(); nextRound(); }
    else if (act === 'final') { showFinal(); }
    else if (act === 'again') { closeSheet(); startQuick(); }
    else if (act === 'home' || act === 'quit') { closeSheet(); goHome(); }
    else if (act === 'close') { closeSheet(); }
    else if (act === 'share') { share(G.mode === 'dailyview' ? G.dailyRec : daily[G.day]); }
  }

  function share(rec) {
    if (!rec) return;
    var pts = points(rec.dist), filled = Math.round(pts / 1000);
    var bar = ''; for (var i = 0; i < 5; i++) bar += i < filled ? (pts >= 3500 ? '🟩' : pts >= 1500 ? '🟨' : '🟥') : '⬛';
    var line = rec.dist === 0 ? 'Hit ' + rec.target + ' in ' + fmtTime(rec.time) + ' 🎯' : 'Got ' + rec.best + ' for ' + rec.target + ' (' + rec.dist + ' away)';
    var text = 'Target Rush · Daily #' + rec.day + '\n' + line + '\n' + bar + '  ' + fmt(pts) + ' / ' + fmt(MAXPTS) + '\n';
    var url = location.origin + location.pathname;
    if (navigator.share) { navigator.share({ title: 'Target Rush', text: text, url: url }).catch(function () { }); }
    else if (navigator.clipboard) navigator.clipboard.writeText(text + url).then(function () { toast('Copied! Paste it anywhere'); }, function () { toast('Could not copy'); });
    else toast('Sharing not supported here');
  }

  function goHome() {
    cancelAnimationFrame(G.raf); G.phase = 'idle'; G.mode = null;
    if (window.TRLetters) TRLetters.stop();
    renderHome(); show('home');
  }

  // ---------- home & stats ----------
  function renderHome() {
    var day = todayIndex(), rec = daily[day], card = $('#dailyCard');
    $('#dailyTitle').textContent = 'Daily Target #' + day;
    card.classList.toggle('done', !!rec);
    if (rec) {
      $('#dailySub').textContent = rec.dist === 0 ? '🎯 Hit ' + rec.target + ' in ' + fmtTime(rec.time) + ' · come back tomorrow' : 'You got ' + rec.best + ' for ' + rec.target + ' · ' + fmt(points(rec.dist)) + ' pts';
      $('#dailyGo').textContent = '✓ Done';
    } else {
      $('#dailySub').textContent = 'Same puzzle for everyone today · always solvable';
      $('#dailyGo').textContent = 'Play';
    }
    document.querySelectorAll('#timerSeg button').forEach(function (b) { b.setAttribute('aria-checked', String(+b.dataset.t === settings.timer)); });
    var streak = dailyStreak();
    $('#homeStats').innerHTML = stats.rounds ?
      '<div><b>' + Math.round(stats.exact / stats.rounds * 100) + '%</b><span>Exact</span></div>' +
      '<div><b>' + fmt(stats.bestGame) + '</b><span>Best game</span></div>' +
      '<div><b>' + streak + '🔥</b><span>Daily streak</span></div>' : '';
    document.body.classList.toggle('muted', !settings.sound);
    var tab = settings.tab === 'letters' || settings.tab === 'friends' ? settings.tab : 'numbers';
    document.querySelectorAll('#gameSwitch button').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.g === tab)); });
    $('#gameSwitch').dataset.on = tab;
    $('#numbersCards').hidden = tab !== 'numbers'; $('#lettersCards').hidden = tab !== 'letters'; $('#friendsCards').hidden = tab !== 'friends';
    $('#tagline').innerHTML = tab === 'letters' ? 'Nine letters. One long word. <b>Thirty seconds.</b>' : tab === 'friends' ? 'Play live with friends. <b>Closest wins.</b>' : 'Six numbers. One target. <b>Thirty seconds.</b>';
    if (tab === 'friends') $('#homeStats').innerHTML = '';
    $('#timerSeg').closest('.setting-row').hidden = tab === 'friends';
    if (tab === 'letters') $('#homeStats').innerHTML = window.TRLetters ? TRLetters.homeStats() : '';
    if (window.TRLetters) TRLetters.renderHome();
  }

  function dailyStreak() {
    var d = todayIndex(), n = 0;
    if (!daily[d]) d--;
    while (daily[d]) { n++; d--; }
    return n;
  }

  function openStats() {
    var r = stats.rounds || 0, pct = r ? Math.round(stats.exact / r * 100) : 0;
    var best = 0, run = 0; Object.keys(daily).map(Number).sort(function (a, b) { return a - b; }).forEach(function (d, i, arr) { run = (i && arr[i - 1] === d - 1) ? run + 1 : 1; if (run > best) best = run; });
    $('#statGrid').innerHTML =
      '<div><b>' + fmt(stats.scored ? Math.round(stats.points / stats.scored) : 0) + '</b><span>Avg round</span></div>' +
      '<div><b>' + r + '</b><span>Rounds</span></div>' +
      '<div><b>' + pct + '%</b><span>Exact</span></div>' +
      '<div><b>' + fmt(stats.bestGame) + '</b><span>Best game</span></div>' +
      '<div><b>' + dailyStreak() + '</b><span>Streak</span></div>' +
      '<div><b>' + best + '</b><span>Best streak</span></div>';
    var rows = [['Exact', stats.exact], ['Within 5', stats.within5], ['Within 10', stats.within10], ['Further', stats.miss]];
    var mx = Math.max.apply(null, rows.map(function (x) { return x[1]; }).concat([1]));
    $('#distChart').innerHTML = '<h3>How close you get</h3>' + rows.map(function (x) {
      return '<div class="dist-row"><span>' + x[0] + '</span><div class="dist-bar" style="width:' + Math.max(8, x[1] / mx * 100) + '%">' + x[1] + '</div></div>';
    }).join('');
    $('#lStatsBox').innerHTML = window.TRLetters ? TRLetters.statsHtml() : '';
    $('#statsOverlay').hidden = false;
  }

  // ---------- confetti ----------
  function confetti() {
    var cv = $('#confetti'), ctx = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.scale(dpr, dpr);
    var cols = ['#5eead4', '#a7f3d0', '#8b5cf6', '#d946ef', '#fb7185', '#fbbf24', '#ffffff'];
    var ps = [];
    for (var i = 0; i < 170; i++) {
      var fromLeft = i % 2 === 0;
      ps.push({ x: fromLeft ? -10 : innerWidth + 10, y: innerHeight * (.55 + Math.random() * .3),
        vx: (fromLeft ? 1 : -1) * (5 + Math.random() * 9), vy: -(10 + Math.random() * 11),
        w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - .5) * .4,
        c: cols[i % cols.length], life: 0 });
    }
    var t0 = performance.now();
    (function frame(now) {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      ps.forEach(function (p) {
        p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2 * Math.abs(Math.cos(p.r * 2)), p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1); ctx.restore();
      });
      if (now - t0 < 3200) requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })(t0);
  }

  // ---------- events ----------
  $('#dailyCard').addEventListener('click', startDaily);
  $('#quickCard').addEventListener('click', startQuick);
  $('#brandBtn').addEventListener('click', function () {
    if (window.TRMP && TRMP.active()) { TRMP.confirmLeave(); return; }
    if ((G.phase === 'play' || (window.TRLetters && TRLetters.playing())) && !confirm('Leave this round?')) return;
    closeSheet(); goHome();
  });
  $('#quitBtn').addEventListener('click', function () {
    if (G.mode === 'mp') { window.TRMP.confirmLeave(); return; }
    if (G.phase === 'play' && !confirm('Leave this game?')) return;
    goHome();
  });
  $('#timerSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    settings.timer = +b.dataset.t; saveAll(); renderHome(); sfx.tap();
  });
  $('#soundBtn').addEventListener('click', function () {
    settings.sound = !settings.sound; saveAll(); document.body.classList.toggle('muted', !settings.sound);
    if (settings.sound) sfx.combine();
    toast(settings.sound ? 'Sound on' : 'Sound off');
  });
  $('#gameSwitch').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || settings.tab === b.dataset.g) return;
    settings.tab = b.dataset.g; saveAll(); renderHome(); sfx.tap();
  });
  $('#helpBtn').addEventListener('click', function () { $('#helpOverlay').hidden = false; });
  $('#statsBtn').addEventListener('click', openStats);
  document.querySelectorAll('.overlay.center').forEach(function (o) {
    o.addEventListener('click', function (e) { if (e.target === o || e.target.closest('[data-close]')) o.hidden = true; });
  });
  $('#picker').addEventListener('click', function (e) { var b = e.target.closest('[data-big]'); if (b) pickBig(+b.dataset.big); });
  $('#tiles').addEventListener('click', function (e) { var b = e.target.closest('.tile'); if (b && b.dataset.id) tapTile(+b.dataset.id); });
  $('#ops').addEventListener('click', function (e) { var b = e.target.closest('[data-op]'); if (b) tapOp(b.dataset.op); });
  $('#undoBtn').addEventListener('click', undo);
  $('#resetBtn').addEventListener('click', reset);
  $('#lockBtn').addEventListener('click', function () { endRound('lock'); });
  $('#sheetBody').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var a = b.dataset.act;
    if (a.indexOf('L-') === 0) window.TRLetters.action(a.slice(2));
    else if (a.indexOf('M-') === 0) window.TRMP.action(a.slice(2));
    else sheetAction(a);
  });

  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    if (k === 'Escape') {
      var open = document.querySelector('.overlay.center:not([hidden])');
      if (open) { open.hidden = true; return; }
      if (window.TRLetters && TRLetters.active()) { TRLetters.key(e); return; }
      if (G.phase === 'play') { G.selected = null; G.op = null; render(); }
      return;
    }
    if (window.TRLetters && TRLetters.active()) { TRLetters.key(e); return; }
    if (G.phase === 'pick' && !$('#picker').hidden && /^[0-4]$/.test(k)) { pickBig(+k); return; }
    if (G.phase !== 'play') return;
    if (/^[1-6]$/.test(k)) { var t = G.tiles[+k - 1]; if (t) tapTile(t.id); }
    else if (k === '+') tapOp('+');
    else if (k === '-') tapOp('−');
    else if (k === '*' || k === 'x' || k === 'X') tapOp('×');
    else if (k === '/') { e.preventDefault(); tapOp('÷'); }
    else if (k === 'Backspace' || k === 'u') undo();
    else if (k === 'Enter') { e.preventDefault(); endRound('lock'); }
  });

  // shared helpers for the letters game (letters.js)
  var numbersMP = {
    prepare: function (round, total, timer, isPicker, pickerName, myTotal) {
      cancelAnimationFrame(G.raf);
      G.mode = 'mp'; G.round = round; G.timer = timer; G.score = myTotal || 0;
      closeSheet(); show('game'); prepBoard();
      $('#roundChip').textContent = 'Round ' + round + ' / ' + total;
      $('#picker').hidden = !isPicker; $('#ready').hidden = isPicker;
      if (!isPicker) {
        $('#readyTitle').textContent = pickerName + ' is choosing…';
        $('#readySub').textContent = 'Get ready. The clock starts as soon as the numbers land.';
        $('#readyBtn').hidden = true;
      }
    },
    deal: function (nums, target) {
      if (G.mode !== 'mp' || G.phase !== 'pick') return;
      $('#picker').hidden = true; $('#ready').hidden = true;
      G.solP = solveAsync(nums, target).then(function (s) { G.solution = s; return s; });
      dealOut(nums, target);
    },
    phase: function () { return G.phase; },
    reset: function () { cancelAnimationFrame(G.raf); G.phase = 'idle'; G.mode = null; }
  };

  window.TR = { numbersMP: numbersMP, $: $, sfx: sfx, tone: tone, buzz: buzz, toast: toast, show: show, fmt: fmt, fmtTime: fmtTime, store: store,
    settings: settings, confetti: confetti, openSheet: openSheet, closeSheet: closeSheet, goHome: goHome, renderHome: renderHome,
    mulberry32: mulberry32, shuffle: shuffle, todayIndex: todayIndex, scoreMeter: scoreMeter, MAXPTS: MAXPTS, esc: esc };

  // ---------- install as an app (PWA) ----------
  var installEvt = null;
  function standalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function updateInstall() { $('#installBtn').hidden = standalone(); }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; updateInstall(); });
  window.addEventListener('appinstalled', function () { installEvt = null; updateInstall(); toast('Installed! Look for Target Rush on your home screen'); });
  $('#installBtn').addEventListener('click', function () {
    if (installEvt) {
      installEvt.prompt();
      installEvt.userChoice.then(function () { installEvt = null; updateInstall(); });
      return;
    }
    var ua = navigator.userAgent, ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var android = /android/i.test(ua), safari = /^((?!chrome|android|crios|fxios).)*safari/i.test(ua), firefox = /firefox|fxios/i.test(ua);
    var steps = ios
      ? ['Tap the <b>Share</b> button <span class="kbd-ico">⬆︎</span> in Safari\'s toolbar.', 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>. Target Rush appears on your home screen like any other app.']
      : android
        ? ['Open the browser menu <b>⋮</b> (top right).', 'Tap <b>Install app</b> or <b>Add to Home screen</b>.', 'Confirm, and Target Rush appears with your other apps.']
        : safari
          ? ['In Safari\'s menu bar choose <b>File</b>.', 'Click <b>Add to Dock…</b>', 'Click <b>Add</b>. Target Rush opens in its own window.']
          : firefox
            ? ['Firefox on computers can\'t install web apps.', 'Open this page in <b>Chrome</b> or <b>Edge</b> and press Install again.']
            : ['Look for the <b>install icon</b> at the right-hand end of the address bar.', 'Or open the browser menu <b>⋮</b> and choose <b>Install Target Rush</b>.', 'It opens in its own window and gets a desktop/start-menu icon.'];
    $('#installSteps').innerHTML = '<ol class="how">' + steps.map(function (t, i) { return '<li><span class="how-n">' + (i + 1) + '</span><div>' + t + '</div></li>'; }).join('') + '</ol>';
    $('#installOverlay').hidden = false;
  });
  updateInstall();

  // first visit: show the rules
  renderHome();
  if (!store.get('seenHelp', false)) { store.set('seenHelp', true); setTimeout(function () { $('#helpOverlay').hidden = false; }, 600); }
  // warm up today's puzzle in the background
  setTimeout(function () { dailyPuzzle(todayIndex()); }, 800);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () { });
})();
