/* Target Rush: letters game ("Word Rush") */
(function () {
  'use strict';
  var TR = window.TR, $ = TR.$, fmt = TR.fmt, sfx = TR.sfx;
  var ROUNDS = 5, MAXPTS = TR.MAXPTS, SLOTS = 9;
  var VOWELS = { A: 15, E: 20, I: 13, O: 13, U: 6 };
  var CONS = { B: 2, C: 3, D: 6, F: 2, G: 3, H: 2, J: 1, K: 1, L: 5, M: 4, N: 8, P: 4, Q: 1, R: 9, S: 9, T: 9, V: 1, W: 1, X: 1, Y: 1, Z: 1 };
  // never suggested in the "best possible" reveal (still accepted if you play them)
  var HIDE = /^(fuck|shit|cunt|twat|wank|bitch|bastard|slut|whore|fag|fagg|dyke|retard|spastic|spaz|chink|piss|cock|dick|prick|arse|tit|bollock|tranny|paki|pussy|bugger)(s|es|ed|ing|er|ers|y|ty|ted|ter|ot|ots)?$/;

  var lstats = Object.assign({ games: 0, rounds: 0, points: 0, bestGame: 0, longest: '', nines: 0, maxed: 0 }, TR.store.get('lstats', {}));
  var ldaily = TR.store.get('ldaily', {});
  var cstats = Object.assign({ games: 0, rounds: 0, solved: 0, points: 0, bestGame: 0, bestTime: 0 }, TR.store.get('cstats', {}));
  var cdaily = TR.store.get('cdaily', {});
  function save() { TR.store.set('lstats', lstats); TR.store.set('ldaily', ldaily); TR.store.set('cstats', cstats); TR.store.set('cdaily', cdaily); }

  // ---------- conundrum words ----------
  var conP = null;
  function rot13(s) { return s.replace(/[a-z]/g, function (c) { return String.fromCharCode((c.charCodeAt(0) - 97 + 13) % 26 + 97); }); }
  function loadCon() {
    if (conP) return conP;
    conP = Promise.all([loadDict(), fetch('conundrums.txt').then(function (r) { if (!r.ok) throw new Error('http'); return r.text(); })])
      .then(function (res) { return res[1].split('\n').filter(function (l) { return l && l.charAt(0) !== '#'; }).map(rot13); })
      .catch(function (e) { conP = null; throw e; });
    return conP;
  }
  function scramble(word, rng) {
    var best = null;
    for (var t = 0; t < 60; t++) {
      var a = TR.shuffle(word.split(''), rng), same = 0;
      for (var i = 0; i < a.length; i++) if (a[i] === word.charAt(i)) same++;
      var s = a.join('');
      if (s !== word && !(dict && dict.set.has(s.toLowerCase())) && s.slice(0, 3) !== word.slice(0, 3)) { if (same === 0) return s; if (!best) best = s; }
    }
    return best || word.split('').reverse().join('');
  }
  function conPoints(solved, hints, elapsed, timer) {
    if (!solved) return 0;
    var speed = timer ? Math.max(0, 1 - elapsed / (timer * 1000)) : Math.exp(-elapsed / 45000);
    return Math.max(250, Math.round((MAXPTS - 1000 * hints) * (0.5 + 0.5 * speed)));
  }

  function pool(obj) { var a = []; Object.keys(obj).forEach(function (k) { for (var i = 0; i < obj[k]; i++) a.push(k); }); return a; }
  function isVowel(c) { return 'AEIOU'.indexOf(c) >= 0; }
  function points(len, maxLen) { return len && maxLen ? Math.round(MAXPTS * Math.pow(Math.min(1, len / maxLen), 2)) : 0; }

  // ---------- dictionary ----------
  var dict = null, dictP = null;
  function loadDict() {
    if (dictP) return dictP;
    dictP = fetch('words.txt').then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.text(); })
      .then(function (t) {
        var list = t.split('\n').filter(function (l) { return l && l.charAt(0) !== '#'; });
        dict = { set: new Set(list), list: list };
        return dict;
      })
      .catch(function (e) { dictP = null; throw e; });
    return dictP;
  }
  function solveLetters(letters) {
    var base = new Array(26).fill(0), cnt = new Array(26), found = [];
    letters.forEach(function (c) { base[c.charCodeAt(0) - 65]++; });
    outer: for (var w = 0; w < dict.list.length; w++) {
      var word = dict.list[w];
      for (var i = 0; i < 26; i++) cnt[i] = base[i];
      for (var j = 0; j < word.length; j++) { if (--cnt[word.charCodeAt(j) - 97] < 0) continue outer; }
      found.push(word);
    }
    found.sort(function (a, b) { return b.length - a.length || (a < b ? -1 : 1); });
    return found;
  }

  // ---------- daily ----------
  function dailyLetters(day) {
    var rng = TR.mulberry32((day * 2246822519) ^ 0x1e77e7);
    for (var tries = 0; tries < 40; tries++) {
      var r = rng(), nv = r < .45 ? 3 : r < .9 ? 4 : 5;
      var v = TR.shuffle(pool(VOWELS), rng), c = TR.shuffle(pool(CONS), rng);
      var letters = TR.shuffle(v.slice(0, nv).concat(c.slice(0, SLOTS - nv)), rng);
      var sol = solveLetters(letters);
      if (sol.length && sol[0].length >= 7) return { day: day, letters: letters, nv: nv, sol: sol };
    }
    return { day: day, letters: letters, nv: nv, sol: sol };
  }

  // ---------- state ----------
  var L = { pend: [], mode: null, round: 0, score: 0, history: [], rack: [], word: [], best: '', phase: 'idle', timer: 30,
    start: 0, deadline: 0, raf: 0, lastSec: -1, day: 0, vPool: [], cPool: [], sol: null, nextId: 1,
    con: false, answer: '', hints: 0, solved: false, used: {} };
  var CIRC = 2 * Math.PI * 100;

  function startQuick() {
    L.mode = 'quick'; L.round = 0; L.score = 0; L.history = []; L.timer = TR.settings.timer;
    TR.show('letters'); nextRound();
  }

  function startDaily() {
    var day = TR.todayIndex();
    if (ldaily[day]) { showDailyDone(ldaily[day]); return; }
    L.mode = 'daily'; L.round = 1; L.score = 0; L.history = []; L.day = day; L.timer = TR.settings.timer;
    TR.show('letters'); prep();
    $('#lRound').textContent = 'Daily Letters #' + day;
    $('#lPicker').hidden = true; $('#lReady').hidden = false;
    $('#lReadyTitle').textContent = 'Daily Letters #' + day;
    $('#lReadySub').textContent = 'Loading the dictionary…';
    $('#lReadyBtn').disabled = true;
    loadDict().then(function () {
      if (L.mode !== 'daily' || L.phase !== 'pick') return;
      var pz = dailyLetters(day);
      $('#lReadySub').textContent = pz.nv + ' vowels · ' + (L.timer ? L.timer + ' seconds' : 'no clock') + ' · one go only';
      $('#lReadyBtn').disabled = false;
      $('#lReadyBtn').onclick = function () {
        $('#lReady').hidden = true;
        L.sol = pz.sol;
        var i = 0;
        (function next() {
          if (L.phase !== 'pick') return;
          addLetter(pz.letters[i++]);
          if (i < SLOTS) setTimeout(next, 110);
        })();
      };
    }, function () { $('#lReadySub').textContent = "Couldn't load the dictionary. Check your connection and try again."; });
  }

  function nextRound() {
    L.round++; prep();
    $('#lRound').textContent = 'Round ' + L.round + ' / ' + ROUNDS;
    $('#lReady').hidden = true; $('#lPicker').hidden = false;
    loadDict().catch(function () { TR.toast("Couldn't load the dictionary"); });
  }

  function prep() {
    cancelAnimationFrame(L.raf);
    L.phase = 'pick'; L.rack = []; L.word = []; L.best = ''; L.sol = null; L.hints = 0; L.solved = false; L.pend = [];
    $('#lReadyBtn').hidden = false;
    L.con = L.mode === 'cquick' || L.mode === 'cdaily';
    $('#letters').classList.toggle('con', L.con); $('#lHint').hidden = !L.con; $('#lHint').disabled = false;
    $('#lLock').textContent = L.con ? 'Give up' : 'Lock in';
    $('#lWrap .target-label').textContent = L.con ? 'SOLVE' : 'BEST';
    L.vPool = TR.shuffle(pool(VOWELS), Math.random); L.cPool = TR.shuffle(pool(CONS), Math.random);
    var scr = $('#letters'); scr.classList.add('picking'); scr.classList.remove('locked');
    setRing(1); $('#lWrap').className = 'target-wrap small stage-ok';
    $('#lClock').textContent = L.timer ? L.timer + 's' : 'Relaxed';
    $('#lBestLen').textContent = '–';
    $('#lBest').innerHTML = L.con ? 'Unscrambling…' : 'Choose your nine letters';
    $('#lScore').textContent = fmt(L.score);
    $('#lScoreChip').style.visibility = L.mode === 'daily' ? 'hidden' : '';
    render(); updatePicker();
  }

  function counts() { var all = L.rack.map(function (t) { return t.ch; }).concat(L.pend), v = 0; all.forEach(function (c) { if (isVowel(c)) v++; }); return { v: v, c: all.length - v }; }
  function canPick(kind) {
    var k = counts(), left = SLOTS - L.rack.length - L.pend.length - 1;
    if (left < 0) return false;
    return kind === 'v' ? (k.v < 5 && left >= Math.max(0, 4 - k.c)) : (k.c < 6 && left >= Math.max(0, 3 - k.v));
  }
  function updatePicker() {
    $('#lVowel').disabled = L.phase !== 'pick' || !canPick('v');
    $('#lCons').disabled = L.phase !== 'pick' || !canPick('c');
    var k = counts();
    $('#lVowel').dataset.n = k.v; $('#lCons').dataset.n = k.c;
  }

  function pick(kind) {
    if (L.phase !== 'pick' || L.mode === 'daily' || $('#lPicker').hidden || !canPick(kind)) return;
    if (L.mode === 'mp') {
      var mc = (kind === 'v' ? L.vPool : L.cPool).pop(); L.pend.push(mc); updatePicker(); sfx.tap();
      window.TRMP.pick({ letters: [mc] }); return;
    }
    addLetter((kind === 'v' ? L.vPool : L.cPool).pop());
  }
  function autoPick() {
    if (L.phase !== 'pick' || L.mode === 'daily' || L.auto || $('#lPicker').hidden) return;
    if (L.mode === 'mp') {
      var batch = [];
      while (L.rack.length + L.pend.length < SLOTS) {
        var k0 = counts(), wv = k0.v < 3 ? true : k0.c < 4 ? false : Math.random() < .38;
        var kd = wv ? (canPick('v') ? 'v' : 'c') : (canPick('c') ? 'c' : 'v');
        var ch0 = (kd === 'v' ? L.vPool : L.cPool).pop(); L.pend.push(ch0); batch.push(ch0);
      }
      updatePicker(); if (batch.length) window.TRMP.pick({ letters: batch }); return;
    }
    L.auto = true;
    (function step() {
      if (L.phase !== 'pick' || L.rack.length >= SLOTS) { L.auto = false; return; }
      var k = counts(), wantV = k.v < 3 ? true : k.c < 4 ? false : Math.random() < .38;
      var kind = wantV ? (canPick('v') ? 'v' : 'c') : (canPick('c') ? 'c' : 'v');
      addLetter((kind === 'v' ? L.vPool : L.cPool).pop());
      setTimeout(step, 120);
    })();
  }

  function addLetter(ch) {
    var t = { id: L.nextId++, ch: ch, vowel: isVowel(ch), fresh: true };
    L.rack.push(t);
    sfx.flip(L.rack.length % 6);
    render(); updatePicker();
    t.fresh = false;
    if (L.rack.length === SLOTS) {
      $('#lPicker').hidden = true;
      loadDict().then(function () {
        if (!L.sol) L.sol = solveLetters(L.rack.map(function (x) { return x.ch; }));
        setTimeout(begin, 450);
      }, function () { TR.toast("Couldn't load the dictionary. Check your connection."); });
    }
  }

  function begin() {
    if (L.phase !== 'pick') return;
    L.phase = 'play';
    $('#letters').classList.remove('picking');
    $('#lBest').innerHTML = L.con ? 'Find the <b>nine-letter</b> word' : 'Tap letters to spell a word';
    if (L.con) $('#lBestLen').textContent = '?';
    L.start = performance.now(); L.deadline = L.start + L.timer * 1000; L.lastSec = -1;
    sfx.land(); render();
    L.raf = requestAnimationFrame(tick);
  }

  function setRing(frac) { $('#lRingFill').style.strokeDashoffset = (CIRC * (1 - frac)).toFixed(2); }
  function tick() {
    if (L.phase !== 'play') return;
    var now = performance.now();
    if (L.timer) {
      var left = Math.max(0, L.deadline - now), frac = left / (L.timer * 1000), sec = Math.ceil(left / 1000);
      setRing(frac); $('#lClock').textContent = sec + 's';
      $('#lWrap').className = 'target-wrap small ' + (frac > .5 ? 'stage-ok' : frac > .2 ? 'stage-warn' : 'stage-danger');
      if (sec !== L.lastSec) { if (sec <= 5 && sec > 0) sfx.tick(sec <= 3); L.lastSec = sec; }
      if (left <= 0) { sfx.end(); endRound(); return; }
    } else $('#lClock').textContent = TR.fmtTime(now - L.start);
    L.raf = requestAnimationFrame(tick);
  }

  // ---------- board ----------
  function current() { return L.word.map(function (id) { return L.rack.find(function (t) { return t.id === id; }).ch; }).join(''); }
  function isWord(w) { return w.length >= 2 && dict && dict.set.has(w.toLowerCase()); }

  function render(popWord) {
    var rack = $('#lRack'), html = '';
    for (var i = 0; i < SLOTS; i++) {
      var t = L.rack[i];
      if (!t) { html += '<div class="ltile empty"></div>'; continue; }
      var used = L.word.indexOf(t.id) >= 0;
      html += '<button class="ltile ' + (t.vowel ? 'vowel' : 'cons') + (used ? ' used' : '') + (t.fresh ? ' flip' : '') + '" data-id="' + t.id + '" aria-label="' + t.ch + '">' + t.ch + '</button>';
    }
    rack.innerHTML = html;
    var w = current(), valid = isWord(w), wh = '';
    for (var j = 0; j < SLOTS; j++) {
      if (j < L.word.length) wh += '<button class="wtile' + (valid ? ' valid' : '') + (popWord && j === L.word.length - 1 ? ' pop' : '') + '" data-pos="' + j + '">' + w.charAt(j) + '</button>';
      else wh += '<div class="wtile empty"></div>';
    }
    var row = $('#lWord'); row.innerHTML = wh; row.classList.toggle('valid', valid);
    $('#lClear').disabled = !L.word.length;
  }

  function afterChange(added) {
    var w = current();
    render(added);
    if (L.phase !== 'play') return;
    if (L.con) {
      if (w.length === SLOTS) {
        if (w === L.answer) { L.solved = true; L.best = w; $('#lBestLen').textContent = '✓'; endRound(); return; }
        sfx.error(); var row = $('#lWord'); row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake');
        TR.toast(isWord(w) ? 'Nice try, but that\'s not the one' : 'Not quite. Keep trying!');
      } else if (added) sfx.tap();
      return;
    }
    if (isWord(w) && w.length > L.best.length) {
      L.best = w;
      $('#lBestLen').textContent = w.length;
      var el = $('#lBestLen'); el.classList.remove('landed'); void el.offsetWidth; el.classList.add('landed');
      sfx.combine();
      if (L.sol && L.sol.length && w.length >= L.sol[0].length) { endRound(); return; }
    } else if (added) sfx.tap();
    showBest();
  }
  function showBest() {
    $('#lBest').innerHTML = L.best ? 'Best: <b>' + L.best + '</b><span class="off near">' + L.best.length + ' letters</span>' : 'Tap letters to spell a word';
  }

  function tapRack(id) {
    if (L.phase !== 'play') return;
    var pos = L.word.indexOf(id);
    if (pos >= 0) { L.word.splice(pos, 1); afterChange(false); sfx.tap(); }
    else { L.word.push(id); afterChange(true); }
  }
  function tapWord(pos) { if (L.phase !== 'play') return; L.word.splice(pos, 1); sfx.tap(); afterChange(false); }
  function clearWord() { if (L.phase !== 'play' || !L.word.length) return; L.word = []; sfx.tap(); afterChange(false); }
  function backspace() { if (L.phase !== 'play' || !L.word.length) return; L.word.pop(); sfx.tap(); afterChange(false); }
  function shuffleRack() {
    if (L.phase !== 'play') return;
    L.rack = TR.shuffle(L.rack.slice(), Math.random); sfx.roll(); render();
    document.querySelectorAll('#lRack .ltile').forEach(function (el, i) { el.style.animationDelay = (i * 25) + 'ms'; el.classList.add('flip'); });
  }
  function typeLetter(ch) {
    var t = L.rack.find(function (x) { return x.ch === ch && L.word.indexOf(x.id) < 0; });
    if (t) { L.word.push(t.id); afterChange(true); }
    else { sfx.error(); var r = $('#lWord'); r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake'); }
  }

  // ---------- end of round ----------
  function endRound() {
    if (L.phase !== 'play') return;
    L.phase = 'over'; cancelAnimationFrame(L.raf);
    var elapsed = performance.now() - L.start;
    $('#letters').classList.add('locked');
    render();
    if (L.con) { endCon(elapsed); return; }
    if (L.mode === 'mp') {
      var ms = L.sol || [], mMax = ms.length ? ms[0].length : 0, mPts = points(L.best.length, mMax);
      var mrec = { letters: L.rack.map(function (t) { return t.ch; }).join(''), word: L.best, len: L.best.length, maxLen: mMax, points: mPts, time: elapsed };
      if (L.best && L.best.length === mMax) { sfx.win(); TR.confetti(); } else if (mPts >= 1500) sfx.near(); else sfx.miss();
      window.TRMP.roundDone('letters', mrec, Promise.resolve(ms), 600);
      return;
    }
    var letters = L.rack.map(function (t) { return t.ch; });
    var sol = L.sol || [], maxLen = sol.length ? sol[0].length : 0;
    var pts = points(L.best.length, maxLen);
    var rec = { letters: letters.join(''), word: L.best, len: L.best.length, maxLen: maxLen, points: pts, time: elapsed };
    L.history.push(rec); L.score += pts;
    lstats.rounds++; lstats.points += pts;
    if (L.best.length > lstats.longest.length) lstats.longest = L.best;
    if (L.best.length === 9) lstats.nines++;
    if (L.best && L.best.length === maxLen) lstats.maxed++;
    var maxed = L.best && L.best.length === maxLen;
    if (maxed) { sfx.win(); TR.confetti(); } else if (pts >= 1500) sfx.near(); else sfx.miss();
    if (L.mode === 'quick') $('#lScore').textContent = fmt(L.score);
    if (L.mode === 'daily') { rec.day = L.day; ldaily[L.day] = rec; lstats.games++; }
    var gameOver = L.mode === 'daily' || L.round >= ROUNDS, newBest = false;
    if (L.mode === 'quick' && gameOver) { lstats.games++; if (L.score > lstats.bestGame) { newBest = true; lstats.bestGame = L.score; } }
    L.newBest = newBest;
    save();
    setTimeout(function () { roundSheet(rec, sol, gameOver); }, maxed ? 900 : 500);
  }

  function verdict(rec) {
    if (!rec.word) return { e: '😶', t: 'No word this time' };
    if (rec.len === rec.maxLen) return rec.len === 9 ? { e: '🌟', t: 'Nine-letter word!' } : { e: '🎯', t: 'Perfect!' };
    var r = rec.len / rec.maxLen;
    return r >= .8 ? { e: '🔥', t: 'So close!' } : r >= .6 ? { e: '👏', t: 'Nice word!' } : { e: '🙂', t: 'Keep at it' };
  }
  function wordTiles(w, cls) {
    return '<div class="mini-word ' + (cls || '') + '">' + w.split('').map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div>';
  }
  function possibleHtml(sol, mine) {
    var show = sol.filter(function (w) { return !HIDE.test(w); });
    if (!show.length) return '';
    var top = show[0].length, list = show.filter(function (w) { return w.length === top; }).slice(0, 8);
    if (list.length < 4) list = list.concat(show.filter(function (w) { return w.length === top - 1; }).slice(0, 6 - list.length));
    return '<div class="method"><h3>Best possible: ' + top + ' letters</h3><div class="word-chips">' + list.map(function (w, i) {
      return '<span class="wchip' + (w.toUpperCase() === mine ? ' mine' : '') + '" style="animation-delay:' + (300 + i * 90) + 'ms">' + w.toUpperCase() + '<i>' + w.length + '</i></span>';
    }).join('') + '</div></div>';
  }

  function roundSheet(rec, sol, gameOver) {
    var v = verdict(rec);
    var html = '<div class="res-head"><div class="res-emoji">' + v.e + '</div><h2 class="res-title" id="sheetTitle">' + v.t + '</h2>' +
      (rec.word ? wordTiles(rec.word, 'big') + '<p class="res-sub">' + rec.len + ' letters · longest possible ' + rec.maxLen + '</p>'
        : '<p class="res-sub">Longest possible was ' + rec.maxLen + ' letters</p>') +
      TR.scoreMeter(rec.points) + '</div>' +
      '<div class="method"><h3>Your letters</h3>' + wordTiles(rec.letters, 'rackview') + '</div>' +
      possibleHtml(sol, rec.word) +
      '<div class="sheet-actions">';
    if (L.mode === 'daily') html += '<button class="btn" data-act="L-home">Home</button><button class="btn primary" data-act="L-share">Share result</button>';
    else if (!gameOver) html += '<button class="btn" data-act="L-home">Quit</button><button class="btn primary" data-act="L-next">Next round →</button>';
    else html += '<button class="btn violet" data-act="L-final" style="grid-column:1/-1">See final score</button>';
    html += '</div>' + (L.mode === 'daily' ? '<p class="next-daily" data-next></p>' : '');
    TR.openSheet(html);
  }

  function finalSheet() {
    var rows = L.history.map(function (h, i) {
      return '<div><span>Round ' + (i + 1) + ' · <b>' + (h.word || '—') + '</b> (' + h.len + '/' + h.maxLen + ')</span><span class="pts' + (h.points ? '' : ' zero') + '">+' + fmt(h.points) + '</span></div>';
    }).join('');
    var s = L.score, line = s >= 22500 ? 'Walking dictionary!' : s >= 17500 ? 'Wordsmith.' : s >= 12500 ? 'Solid game.' : s >= 7500 ? 'Warming up…' : 'Tricky letters. Go again?';
    var html = '<div class="res-head"><div class="res-emoji">🏁</div><h2 class="res-title" id="sheetTitle">' + line + '</h2>' +
      '<div class="big-score" data-count="' + s + '">0</div><div class="big-max">out of ' + fmt(ROUNDS * MAXPTS) + '</div>' +
      '<p class="res-sub">Best ever ' + fmt(lstats.bestGame) + '</p>' + (L.newBest ? '<span class="new-best">NEW PERSONAL BEST</span>' : '') + '</div>' +
      '<div class="summary">' + rows + '</div>' +
      '<div class="sheet-actions"><button class="btn" data-act="L-home">Home</button><button class="btn primary" data-act="L-again">Play again</button></div>';
    if (L.newBest) TR.confetti();
    TR.openSheet(html);
  }

  function showDailyDone(rec) {
    var v = verdict(rec);
    L.viewRec = rec;
    TR.openSheet('<div class="res-head"><div class="res-emoji">' + v.e + '</div><h2 class="res-title" id="sheetTitle">Daily Letters #' + rec.day + ' done</h2>' +
      (rec.word ? wordTiles(rec.word, 'big') : '') +
      '<p class="res-sub">' + (rec.word ? rec.len + ' letters' : 'No word') + ' · longest possible ' + rec.maxLen + '</p>' + TR.scoreMeter(rec.points) + '</div>' +
      '<div class="sheet-actions"><button class="btn" data-act="L-close">Close</button><button class="btn primary" data-act="L-share">Share result</button></div>' +
      '<p class="next-daily" data-next></p>');
  }

  function share() {
    var rec = L.viewRec && L.mode !== 'daily' ? L.viewRec : ldaily[L.day] || L.viewRec;
    if (!rec) return;
    var bar = ''; for (var i = 0; i < rec.maxLen; i++) bar += i < rec.len ? (rec.len === rec.maxLen ? '🟩' : '🟨') : '⬛';
    var text = 'Target Rush · Daily Letters #' + rec.day + '\n' + (rec.word ? rec.len + '-letter word' : 'No word') + ' (best possible ' + rec.maxLen + ')\n' +
      bar + '  ' + fmt(rec.points) + ' / ' + fmt(MAXPTS) + '\n';
    var url = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: 'Target Rush', text: text, url: url }).catch(function () { });
    else if (navigator.clipboard) navigator.clipboard.writeText(text + url).then(function () { TR.toast('Copied! Paste it anywhere'); }, function () { TR.toast('Could not copy'); });
    else TR.toast('Sharing not supported here');
  }

  // ---------- conundrum ----------
  function startConQuick() {
    L.mode = 'cquick'; L.round = 0; L.score = 0; L.history = []; L.timer = TR.settings.timer; L.used = {};
    TR.show('letters'); conRound();
  }
  function startConDaily() {
    var day = TR.todayIndex();
    if (cdaily[day]) { conDailyDone(cdaily[day]); return; }
    L.mode = 'cdaily'; L.round = 1; L.score = 0; L.history = []; L.day = day; L.timer = TR.settings.timer;
    TR.show('letters'); prep();
    $('#lRound').textContent = 'Daily Conundrum #' + day;
    $('#lPicker').hidden = true; $('#lReady').hidden = false;
    $('#lReadyTitle').textContent = 'Daily Conundrum #' + day;
    $('#lReadySub').textContent = 'Loading…'; $('#lReadyBtn').disabled = true;
    loadCon().then(function (list) {
      if (L.mode !== 'cdaily' || L.phase !== 'pick') return;
      var rng = TR.mulberry32((day * 3266489917) ^ 0xc0d1e);
      var word = list[Math.floor(rng() * list.length)].toUpperCase();
      $('#lReadySub').textContent = 'One nine-letter word · ' + (L.timer ? L.timer + ' seconds' : 'no clock') + ' · one go only';
      $('#lReadyBtn').disabled = false;
      $('#lReadyBtn').onclick = function () { $('#lReady').hidden = true; dealCon(word, scramble(word, rng)); };
    }, function () { $('#lReadySub').textContent = "Couldn't load the puzzle. Check your connection and try again."; });
  }
  function conRound() {
    L.round++; prep();
    $('#lRound').textContent = 'Conundrum ' + L.round + ' / ' + ROUNDS;
    $('#lPicker').hidden = true; $('#lReady').hidden = true;
    loadCon().then(function (list) {
      if (L.mode !== 'cquick' || L.phase !== 'pick') return;
      var word;
      do { word = list[Math.floor(Math.random() * list.length)]; } while (L.used[word]);
      L.used[word] = 1; word = word.toUpperCase();
      dealCon(word, scramble(word, Math.random));
    }, function () { TR.toast("Couldn't load the puzzle. Check your connection."); });
  }
  function dealCon(word, mixed) {
    L.answer = word; L.sol = [word.toLowerCase()];
    var i = 0;
    (function next() {
      if (L.phase !== 'pick') return;
      addLetter(mixed.charAt(i++));
      if (i < SLOTS) setTimeout(next, 90);
    })();
  }
  function hint() {
    if (L.phase !== 'play' || !L.con) return;
    if (L.hints >= 4) { TR.toast('No more hints. You can do this!'); return; }
    L.hints++;
    // rebuild the word as the first L.hints letters of the answer
    var ids = [], taken = {};
    for (var i = 0; i < L.hints; i++) {
      var t = L.rack.find(function (x) { return x.ch === L.answer.charAt(i) && !taken[x.id]; });
      taken[t.id] = 1; ids.push(t.id);
    }
    L.word = ids;
    $('#lHint').disabled = L.hints >= 4;
    $('#lBest').innerHTML = 'Hints used: <b>' + L.hints + '</b><span class="off mid">−' + fmt(1000 * L.hints) + ' max</span>';
    TR.tone(880, .12, 'sine', .1); TR.tone(1320, .15, 'sine', .08, .08);
    render(true);
  }
  function endCon(elapsed) {
    var pts = conPoints(L.solved, L.hints, elapsed, L.timer);
    var rec = { answer: L.answer, solved: L.solved, hints: L.hints, time: elapsed, points: pts, scramble: L.rack.map(function (t) { return t.ch; }).join('') };
    L.history.push(rec); L.score += pts;
    cstats.rounds++; cstats.points += pts;
    if (L.solved) { cstats.solved++; if (!cstats.bestTime || elapsed < cstats.bestTime) cstats.bestTime = elapsed; sfx.win(); TR.confetti(); } else sfx.miss();
    if (L.mode === 'cquick') $('#lScore').textContent = fmt(L.score);
    if (L.mode === 'cdaily') { rec.day = L.day; cdaily[L.day] = rec; cstats.games++; }
    var gameOver = L.mode === 'cdaily' || L.round >= ROUNDS;
    L.newBest = false;
    if (L.mode === 'cquick' && gameOver) { cstats.games++; if (L.score > cstats.bestGame) { L.newBest = true; cstats.bestGame = L.score; } }
    save();
    if (!L.solved) { L.word = []; render(); }
    setTimeout(function () { conSheet(rec, gameOver); }, L.solved ? 900 : 500);
  }
  function conHead(rec) {
    var t = rec.solved ? { e: '🧩', t: 'Solved in ' + TR.fmtTime(rec.time) + '!' } : { e: '🔐', t: 'The answer was…' };
    return '<div class="res-head"><div class="res-emoji">' + t.e + '</div><h2 class="res-title" id="sheetTitle">' + t.t + '</h2>' +
      wordTiles(rec.answer, 'big') +
      '<p class="res-sub">' + (rec.solved ? (rec.hints ? rec.hints + ' hint' + (rec.hints > 1 ? 's' : '') + ' used' : 'No hints. Brilliant!') : 'Scrambled as ' + rec.scramble) + '</p>' +
      TR.scoreMeter(rec.points) + '</div>';
  }
  function conSheet(rec, gameOver) {
    var html = conHead(rec) + '<div class="sheet-actions">';
    if (L.mode === 'cdaily') html += '<button class="btn" data-act="L-home">Home</button><button class="btn primary" data-act="L-cshare">Share result</button>';
    else if (!gameOver) html += '<button class="btn" data-act="L-home">Quit</button><button class="btn primary" data-act="L-cnext">Next conundrum →</button>';
    else html += '<button class="btn violet" data-act="L-cfinal" style="grid-column:1/-1">See final score</button>';
    html += '</div>' + (L.mode === 'cdaily' ? '<p class="next-daily" data-next></p>' : '');
    TR.openSheet(html);
  }
  function conFinal() {
    var solved = L.history.filter(function (h) { return h.solved; }).length;
    var rows = L.history.map(function (h, i) {
      return '<div><span>' + (i + 1) + ' · <b>' + h.answer + '</b> ' + (h.solved ? '✓ ' + TR.fmtTime(h.time) : '✗') + '</span><span class="pts' + (h.points ? '' : ' zero') + '">+' + fmt(h.points) + '</span></div>';
    }).join('');
    var line = solved === 5 ? 'Clean sweep!' : solved >= 4 ? 'Puzzle master.' : solved >= 2 ? 'Nicely done.' : 'Brain-twisters, those. Go again?';
    var html = '<div class="res-head"><div class="res-emoji">🏁</div><h2 class="res-title" id="sheetTitle">' + line + '</h2>' +
      '<div class="big-score" data-count="' + L.score + '">0</div><div class="big-max">out of ' + fmt(ROUNDS * MAXPTS) + '</div>' +
      '<p class="res-sub">' + solved + ' of ' + ROUNDS + ' solved · best run ' + fmt(cstats.bestGame) + '</p>' + (L.newBest ? '<span class="new-best">NEW PERSONAL BEST</span>' : '') + '</div>' +
      '<div class="summary">' + rows + '</div>' +
      '<div class="sheet-actions"><button class="btn" data-act="L-home">Home</button><button class="btn primary" data-act="L-cagain">Play again</button></div>';
    if (L.newBest) TR.confetti();
    TR.openSheet(html);
  }
  function conDailyDone(rec) {
    L.viewCon = rec;
    TR.openSheet(conHead(rec).replace('id="sheetTitle">', 'id="sheetTitle">Daily #' + rec.day + ' · ') +
      '<div class="sheet-actions"><button class="btn" data-act="L-close">Close</button><button class="btn primary" data-act="L-cshare">Share result</button></div><p class="next-daily" data-next></p>');
  }
  function conShare() {
    var rec = L.mode === 'cdaily' ? cdaily[L.day] : L.viewCon;
    if (!rec) return;
    var line = rec.solved ? '🧩 Solved in ' + TR.fmtTime(rec.time) + (rec.hints ? ' (' + rec.hints + ' hint' + (rec.hints > 1 ? 's' : '') + ')' : ' · no hints') : '🔐 Stumped me';
    var filled = Math.round(rec.points / 1000), bar = '';
    for (var i = 0; i < 5; i++) bar += i < filled ? '🟩' : '⬛';
    var text = 'Target Rush · Daily Conundrum #' + rec.day + '\n' + line + '\n' + bar + '  ' + fmt(rec.points) + ' / ' + fmt(MAXPTS) + '\n';
    var url = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: 'Target Rush', text: text, url: url }).catch(function () { });
    else if (navigator.clipboard) navigator.clipboard.writeText(text + url).then(function () { TR.toast('Copied! Paste it anywhere'); }, function () { TR.toast('Could not copy'); });
    else TR.toast('Sharing not supported here');
  }

  function stop() { cancelAnimationFrame(L.raf); L.phase = 'idle'; L.mode = null; L.auto = false; }

  // ---------- home & stats ----------
  function lStreak() { var d = TR.todayIndex(), n = 0; if (!ldaily[d]) d--; while (ldaily[d]) { n++; d--; } return n; }
  function renderHome() {
    var day = TR.todayIndex(), rec = ldaily[day];
    $('#lDailyTitle').textContent = 'Daily Letters #' + day;
    $('#lDailyCard').classList.toggle('done', !!rec);
    $('#lDailySub').textContent = rec ? (rec.word ? rec.len + '-letter word (best ' + rec.maxLen + ') · ' + fmt(rec.points) + ' pts' : 'No word today · come back tomorrow')
      : 'Same nine letters for everyone · a 7+ letter word is always possible';
    $('#lDailyGo').textContent = rec ? '✓ Done' : 'Play';
    var cr = cdaily[day];
    $('#cDailyTitle').textContent = 'Daily Conundrum #' + day;
    $('#cDailyCard').classList.toggle('done', !!cr);
    $('#cDailySub').textContent = cr ? (cr.solved ? 'Solved in ' + TR.fmtTime(cr.time) + (cr.hints ? ' with ' + cr.hints + ' hint' + (cr.hints > 1 ? 's' : '') : '') + ' · ' + fmt(cr.points) + ' pts' : 'Not solved today · come back tomorrow')
      : 'One scrambled nine-letter word for everyone';
    $('#cDailyGo').textContent = cr ? '✓ Done' : 'Play';
  }
  function homeStats() {
    if (!lstats.rounds) return '';
    return '<div><b>' + fmt(Math.round(lstats.points / lstats.rounds)) + '</b><span>Avg round</span></div>' +
      '<div><b>' + fmt(lstats.bestGame) + '</b><span>Best game</span></div>' +
      '<div><b>' + lStreak() + '🔥</b><span>Daily streak</span></div>';
  }
  function statsHtml() {
    if (!lstats.rounds) return conStatsHtml();
    return '<h3 class="stats-sub">Letters</h3><div class="stat-grid">' +
      '<div><b>' + lstats.rounds + '</b><span>Rounds</span></div>' +
      '<div><b>' + fmt(Math.round(lstats.points / lstats.rounds)) + '</b><span>Avg round</span></div>' +
      '<div><b>' + fmt(lstats.bestGame) + '</b><span>Best game</span></div>' +
      '<div><b>' + Math.round(lstats.maxed / lstats.rounds * 100) + '%</b><span>Perfect</span></div>' +
      '<div><b>' + lstats.nines + '</b><span>9-letter</span></div>' +
      '<div><b>' + lStreak() + '</b><span>Streak</span></div></div>' +
      (lstats.longest ? '<p class="longest">Longest word: <b>' + lstats.longest + '</b></p>' : '') + conStatsHtml();
  }
  function conStatsHtml() {
    if (!cstats.rounds) return '';
    return '<h3 class="stats-sub">Conundrum</h3><div class="stat-grid">' +
      '<div><b>' + cstats.rounds + '</b><span>Played</span></div>' +
      '<div><b>' + Math.round(cstats.solved / cstats.rounds * 100) + '%</b><span>Solved</span></div>' +
      '<div><b>' + (cstats.bestTime ? TR.fmtTime(cstats.bestTime) : '–') + '</b><span>Fastest</span></div>' +
      '<div><b>' + fmt(Math.round(cstats.points / cstats.rounds)) + '</b><span>Avg round</span></div>' +
      '<div><b>' + fmt(cstats.bestGame) + '</b><span>Best run</span></div>' +
      '<div><b>' + cStreak() + '</b><span>Streak</span></div></div>';
  }
  function cStreak() { var d = TR.todayIndex(), n = 0; if (!cdaily[d]) d--; while (cdaily[d]) { n++; d--; } return n; }

  function action(a) {
    if (a === 'next') { TR.closeSheet(); nextRound(); }
    else if (a === 'final') finalSheet();
    else if (a === 'again') { TR.closeSheet(); startQuick(); }
    else if (a === 'home') { TR.closeSheet(); TR.goHome(); }
    else if (a === 'close') { TR.closeSheet(); }
    else if (a === 'share') share();
    else if (a === 'cnext') { TR.closeSheet(); conRound(); }
    else if (a === 'cfinal') conFinal();
    else if (a === 'cagain') { TR.closeSheet(); startConQuick(); }
    else if (a === 'cshare') conShare();
  }

  function key(e) {
    var k = e.key;
    if (L.phase === 'pick' && L.mode !== 'daily') {
      if (k === 'v' || k === 'V') pick('v'); else if (k === 'c' || k === 'C') pick('c');
      return;
    }
    if (L.phase !== 'play') return;
    if (k === '?' && L.con) hint();
    else if (/^[a-zA-Z]$/.test(k)) typeLetter(k.toUpperCase());
    else if (k === 'Backspace') { e.preventDefault(); backspace(); }
    else if (k === 'Escape' || k === ' ') { e.preventDefault(); clearWord(); }
    else if (k === 'Enter') { e.preventDefault(); endRound(); }
  }

  // ---------- events ----------
  $('#lDailyCard').addEventListener('click', startDaily);
  $('#lQuickCard').addEventListener('click', startQuick);
  $('#lVowel').addEventListener('click', function () { pick('v'); });
  $('#lCons').addEventListener('click', function () { pick('c'); });
  $('#lAuto').addEventListener('click', autoPick);
  $('#lRack').addEventListener('click', function (e) { var b = e.target.closest('.ltile[data-id]'); if (b) tapRack(+b.dataset.id); });
  $('#lWord').addEventListener('click', function (e) { var b = e.target.closest('.wtile[data-pos]'); if (b) tapWord(+b.dataset.pos); });
  $('#lShuffle').addEventListener('click', shuffleRack);
  $('#lClear').addEventListener('click', clearWord);
  $('#lLock').addEventListener('click', endRound);
  $('#lHint').addEventListener('click', hint);
  $('#cDailyCard').addEventListener('click', startConDaily);
  $('#cQuickCard').addEventListener('click', startConQuick);
  $('#lQuit').addEventListener('click', function () {
    if (L.mode === 'mp') { window.TRMP.confirmLeave(); return; }
    if (L.phase === 'play' && !confirm('Leave this game?')) return;
    TR.goHome();
  });

  var lettersMP = {
    prepare: function (round, total, timer, isPicker, pickerName, myTotal) {
      cancelAnimationFrame(L.raf);
      L.mode = 'mp'; L.round = round; L.timer = timer; L.score = myTotal || 0;
      TR.closeSheet(); TR.show('letters'); prep();
      $('#lRound').textContent = 'Round ' + round + ' / ' + total;
      $('#lPicker').hidden = !isPicker; $('#lReady').hidden = isPicker;
      if (!isPicker) {
        $('#lReadyTitle').textContent = pickerName + ' is choosing…';
        $('#lReadySub').textContent = 'Watch the letters arrive. The clock starts when all nine are in.';
        $('#lReadyBtn').hidden = true;
      }
      loadDict().catch(function () { TR.toast("Couldn't load the dictionary"); });
    },
    letter: function (ch) {
      if (L.mode !== 'mp' || L.phase !== 'pick' || L.rack.length >= SLOTS) return;
      var i = L.pend.indexOf(ch); if (i >= 0) L.pend.splice(i, 1);
      if (L.rack.length === SLOTS - 1) $('#lReady').hidden = true;
      addLetter(ch);
    },
    phase: function () { return L.phase; },
    reset: function () { stop(); },
    solve: function (letters) { return loadDict().then(function () { return solveLetters(letters); }); }
  };

  window.TRLetters = {
    mp: lettersMP,
    action: action, key: key, stop: stop, renderHome: renderHome, homeStats: homeStats, statsHtml: statsHtml,
    active: function () { return $('#letters').classList.contains('active') && $('#sheetOverlay').hidden; },
    playing: function () { return L.phase === 'play'; },
    _con: function () { return L; },
    _solve: function (letters) { return loadDict().then(function () { return solveLetters(letters); }); }
  };
  TR.renderHome();
})();
