/* Bedtime lock: Target Rush sleeps from 8pm to 8am (device time). No unlock, by design. */
(function () {
  'use strict';
  var START = 20, END = 8;
  var MESSAGES = [
    { t: 'The numbers have gone to bed!', m: 'Even <b>100</b> needs a rest. While you sleep, your brain files away everything you practised today, so tomorrow you\'ll hit those targets faster. 🧠' },
    { t: "Tonight's target: 10 hours", m: 'Closest wins, and there\'s no clock, only snoring. Sleep is when your brain gets stronger. The more you sleep, the sharper your maths! 🎯' },
    { t: 'Conundrum time: P E L S E', m: 'Unscrambled, it spells <b>SLEEP</b>. That\'s the answer to everything right now! Your brain needs it to remember all those clever words. 🔤' },
    { t: 'You picked: Z, Z, Z, Z…', m: 'And the longest word in the letters round is… <b>SNORE</b>! Brains grow while you sleep, so off you go. 😴' },
    { t: '30 seconds? Not tonight!', m: 'The clock\'s out of time until morning. Top players know the secret move: a good night\'s sleep. It makes you quicker AND happier. ⏰' },
    { t: '8 × 8 = 64… zzz…', m: 'Even the times tables are yawning. Sleeping helps you remember facts like 7 × 8 = 56. Seriously, scientists checked! 🌙' },
    { t: 'Game paused for brain charging', m: 'Your brain is like a phone: it needs to recharge overnight. Plug in to your pillow and come back at full power! 🔋' }
  ];
  function isBedtime(d) { var h = d.getHours(); return h >= START || h < END; }
  function locked() { return isBedtime(new Date()); }
  function untilMorning() {
    var d = new Date(), m = new Date(d); m.setHours(END, 0, 0, 0); if (m <= d) m.setDate(m.getDate() + 1);
    var mins = Math.ceil((m - d) / 60000), h = Math.floor(mins / 60), mm = mins % 60;
    return (h ? h + 'h ' : '') + mm + 'm';
  }

  // ---- overlay ----
  var el = document.createElement('div');
  el.id = 'bedtime'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML =
    '<div class="bt-stars"></div><div class="bt-moon"></div>' +
    '<div class="bt-card">' +
    '<div class="bt-z"><span>z</span><span>z</span><span>Z</span></div>' +
    '<div class="bt-emoji">😴</div>' +
    '<p class="bt-kicker">TARGET RUSH IS ASLEEP</p>' +
    '<h2 class="bt-title" id="btTitle"></h2>' +
    '<p class="bt-msg" id="btMsg"></p>' +
    '<p class="bt-back">Back at <b>8:00am</b> · in <b id="btLeft"></b></p>' +
    '<p class="bt-night">Goodnight! 🌙</p>' +
    '</div>';
  var stars = '';
  for (var i = 0; i < 50; i++) stars += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;animation-delay:' + (Math.random() * 3).toFixed(1) + 's"></i>';
  el.querySelector('.bt-stars').innerHTML = stars;
  document.body.appendChild(el);

  var shownMsg = -1;
  function show() {
    if (el.hidden) {
      shownMsg = (shownMsg + 1 + Math.floor(Math.random() * (MESSAGES.length - 1))) % MESSAGES.length;
      var m = MESSAGES[shownMsg];
      el.querySelector('#btTitle').textContent = m.t;
      el.querySelector('#btMsg').innerHTML = m.m;
      el.hidden = false;
      document.body.classList.add('bedtime-on');
    }
    el.querySelector('#btLeft').textContent = untilMorning();
  }
  function hide() { if (!el.hidden) { el.hidden = true; document.body.classList.remove('bedtime-on'); } }
  function check() {
    if (locked()) show(); else hide();
    // gentle warning five minutes before bedtime
    var d = new Date();
    if (d.getHours() === START - 1 && d.getMinutes() >= 55 && !check.warned && window.TR && window.TR.toast) {
      check.warned = true; window.TR.toast('🌙 Five minutes until bedtime! Finish your round.');
    }
  }

  // block the game's keyboard shortcuts while asleep
  document.addEventListener('keydown', function (e) {
    if (el.hidden) return;
    e.stopImmediatePropagation(); e.preventDefault();
  }, true);

  check();
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  window.TRBedtime = { check: check, locked: locked };
})();
